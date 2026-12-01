import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';

const POLL_INTERVAL_MS = 1500;
// Someone far back in the queue cannot be called for at least several turns
// (a spin takes ~10 s), so they poll less often — at an event with many people
// waiting, status polling is by far most of the server's traffic. Anyone in the
// first places (or already playing) keeps the quick refresh.
const FAR_BACK_POLL_MS = 4000;
const FAR_BACK_FROM_POSITION = 3; // 0 = next in line
// Retry codes that mean the guest really pushed the wheel (see ws/hub.js): their turn screen must show the "spin again" message.
const WHEEL_TOUCHED_RETRIES = ['SPIN_TOO_WEAK', 'SPIN_ABNORMAL_STOP'];
// Phone is no longer a fixed field — it's available as an optional custom
// guest-form field (see routes/campaigns.js's campaign_fields, scope='guest')
// like everything else beyond the three fixed firstName/lastName/email.
const EMPTY_FORM = { firstName: '', lastName: '', email: '', consent: false, marketingConsent: false, customFields: {} };

// One random id per browser, reused across every campaign this browser ever
// plays — hardens the backend's "already played" guard (guestQueue.js's
// hasAlreadyPlayed) beyond email matching alone, which iOS's "Hide My Email"
// autofill (a fresh random relay address per submission) or simple retyping
// can both slip past. Deliberately global (not per-token/campaign) since the
// backend already scopes its own check to one campaign at a time. Not
// device-proof — Private Browsing or clearing site data resets it just like
// it already resets the session-resume token below — but it closes the much
// more common "same normal tab, different email" case.
const DEVICE_ID_KEY = 'prizeflow_guest_device_id';
function getOrCreateDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch (e) {
    return null; // localStorage unavailable (Private Browsing in some browsers, storage disabled) — join still works, just without this extra guard
  }
}

/// Shared logic behind the guest queue experience — used both by the public
/// per-guest page (Guest.jsx, one phone = one session, persisted so a re-scan
/// resumes) and the staff-triggered kiosk overlay (LaunchCampaign.jsx, one
/// shared device cycling through walk-up guests, never persisted, and
/// auto-returns to the form after the reveal instead of staying on it).
///
/// `source` is recorded on the resulting distribution's Operator column in
/// History (see guestQueue.js) so staff can tell "a guest scanned this on
/// their own phone" (source: 'guest') apart from "an operator ran this from
/// the Launch page's kiosk button for a walk-up guest without a phone"
/// (source: 'kiosk').
export function useGuestFlow({ token, persistSession = false, autoReturnMs = null, source = 'guest', watchConnection = false }) {
  const storageKey = `prizeflow_guest_session_${token}`;
  const [view, setView] = useState('loading'); // loading | no_campaign | form | queue | expired
  const [campaignInfo, setCampaignInfo] = useState(null);
  // Pinned to the CAMPAIGN's own language (routes/campaigns.js), never the
  // global i18next language — the admin panel (Phase 2) sets that globally
  // for its own UI, and a staff kiosk (LaunchCampaign.jsx) can have an
  // admin-language UI open around a different-language guest overlay at the
  // same time. useTranslation's `lng` option gives this hook's `t` its own
  // fixed language independent of that global state, so the two never fight.
  const { t } = useTranslation('translation', { lng: campaignInfo?.language || 'en' });
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  // True between submitting the form and the guest moving on from the
  // optional "leave a Google review" screen, for campaigns that place that
  // invite BEFORE the game (see GuestFlowScreen's ReviewGate). Purely a
  // client-side interstitial — the guest is already in the queue server-side
  // meanwhile. Never set for a resumed session or the staff kiosk.
  const [reviewPending, setReviewPending] = useState(false);
  // The wheel is already armed for this guest while the 'before' review screen is shown (they joined the queue when the form was sent).
  // A guest who goes and spins without leaving the review must SEE their game: the screen gives way as soon as the wheel moves for
  // them, and the review invite is offered again on the result screen instead (reviewMissed).
  const [reviewMissed, setReviewMissed] = useState(false);
  const sessionTokenRef = useRef(persistSession ? localStorage.getItem(storageKey) : null);

  // Staff kiosk only (watchConnection): is the cloud still reachable from this
  // tablet? A cheap request every few seconds; two network failures in a row
  // (a failed fetch, not an HTTP error) means the connection is lost, which lets
  // the overlay offer to switch to the local event box.
  const [connectionLost, setConnectionLost] = useState(false);
  useEffect(() => {
    if (!watchConnection) return undefined;
    let failures = 0;
    let cancelled = false;
    async function beat() {
      try {
        await api.getGuestCampaign(token);
        failures = 0;
      } catch (err) {
        if (err instanceof TypeError) failures += 1; // network failure, not a server answer
      }
      if (!cancelled) setConnectionLost(failures >= 2);
    }
    const t = setInterval(beat, 4000);
    return () => { cancelled = true; clearInterval(t); };
  }, [watchConnection, token]);

  function checkCampaign() {
    return api.getGuestCampaign(token)
      .then((res) => {
        setCampaignInfo(res);
        // a draft campaign already has its public link: a waiting page until it is activated
        setView(res.active ? 'form' : res.waiting ? 'waiting' : 'no_campaign');
      })
      .catch(() => setView('no_campaign'));
  }

  // Waiting for the campaign to start: look again every few seconds, the same page then turns into the form by itself.
  useEffect(() => {
    if (view !== 'waiting') return undefined;
    const timer = setInterval(() => { checkCampaign(); }, 8000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, token]);

  useEffect(() => {
    if (sessionTokenRef.current) { setView('queue'); return; }
    checkCampaign();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Poll while in queue, but stop once a terminal state is reached — no need
  // to keep hitting the server once the turn is done, expired, or the guest
  // was cancelled/skipped by staff from the Launch page.
  const TERMINAL_STATUSES = ['expired', 'cancelled', 'skipped'];
  useEffect(() => {
    if (view !== 'queue') return undefined;
    if (status && (status.status === 'done' || TERMINAL_STATUSES.includes(status.status))) return undefined;
    let cancelled = false;
    let timer = null;
    let lastPosition = null;

    async function poll() {
      // restart() clears the session and re-checks the campaign while the view
      // is still 'queue' for a moment: a poll with no session can only come
      // back "not found" and, on a fast network (the offline event box), could
      // land after the form is shown again and flip it to "expired".
      if (!sessionTokenRef.current) return;
      try {
        const res = await api.getGuestStatus(token, sessionTokenRef.current);
        if (cancelled) return;
        if (!res.found) {
          if (persistSession) localStorage.removeItem(storageKey);
          setView('expired');
          return;
        }
        lastPosition = res.status === 'waiting' && typeof res.position === 'number' ? res.position : null;
        setStatus(res);
        if (TERMINAL_STATUSES.includes(res.status)) {
          if (persistSession) localStorage.removeItem(storageKey);
          setView('expired');
        }
      } catch {
        // transient network hiccup — just try again next tick
      }
    }

    async function loop() {
      await poll();
      if (cancelled) return;
      timer = setTimeout(loop, lastPosition !== null && lastPosition >= FAR_BACK_FROM_POSITION ? FAR_BACK_POLL_MS : POLL_INTERVAL_MS);
    }
    loop();
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, token, status?.status]);

  // The guest launched the wheel (or already got their result, or the launch was too weak and must be redone) while the review
  // screen was still up: leave it at once so they see the wheel, the "spin again" message or their gift.
  useEffect(() => {
    if (!reviewPending || !status) return;
    const wheelMoved = status.status === 'done'
      || (status.status === 'active' && (status.launched || WHEEL_TOUCHED_RETRIES.includes(status.retryMessage)));
    if (wheelMoved) {
      setReviewPending(false);
      setReviewMissed(true);
    }
  }, [reviewPending, status]);

  // Kiosk mode only: auto-return to the form a fixed delay after the reveal,
  // ready for the next walk-up guest.
  useEffect(() => {
    if (!autoReturnMs || status?.status !== 'done') return undefined;
    const t = setTimeout(() => restart(), autoReturnMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, autoReturnMs]);

  // The Google review invite is shown only AFTER the gift is won (see the
  // "done" view in GuestFlowScreen) and is purely optional — Google's terms
  // forbid conditioning any reward or game access on leaving a review, even
  // as an unverified "friction gate". Nothing here blocks or delays the spin.
  function openReviewLink() {
    window.open(campaignInfo.googleReviewUrl, '_blank', 'noopener');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.consent) { setError(t('errors.consentRequired')); return; }
    // Client-side check of this campaign's own required custom fields (see
    // GuestFlowScreen.jsx) — the backend re-validates the same thing against
    // its own current field list regardless, this is just faster feedback.
    for (const f of campaignInfo?.guestFields || []) {
      if (!f.required) continue;
      const v = form.customFields[f.label];
      const empty = f.fieldType === 'multi_choice' ? !(Array.isArray(v) && v.length) : f.fieldType === 'checkbox' ? !v : !String(v || '').trim();
      // f.label is the admin's own field name — never translated, only the
      // surrounding sentence is (see errors.fieldRequired's {{label}}).
      if (empty) { setError(t('errors.fieldRequired', { label: f.label })); return; }
    }
    setError('');
    await joinQueue();
  }

  async function joinQueue() {
    setBusy(true);
    setError('');
    try {
      const res = await api.joinGuestQueue(token, { ...form, source, deviceId: getOrCreateDeviceId() });
      if (persistSession) localStorage.setItem(storageKey, res.sessionToken);
      sessionTokenRef.current = res.sessionToken;
      setStatus(null);
      // one review invite per campaign: Google OR Booking (never both), same 'before' behaviour for either
      setReviewPending(
        source !== 'kiosk' && (
          (!!campaignInfo?.googleReviewRequired && campaignInfo?.googleReviewPosition === 'before' && !!campaignInfo?.googleReviewUrl)
          || (!!campaignInfo?.bookingReviewRequired && campaignInfo?.bookingReviewPosition === 'before' && !!campaignInfo?.bookingReviewUrl)
        )
      );
      setView('queue');
    } catch (err) {
      // The backend only ever sends back a stable code for these two
      // (guestQueue.js's join()) — translate them here rather than show the
      // raw code, which used to leak straight to the guest for
      // NO_ACTIVE_CAMPAIGN specifically. Anything else (a validation message
      // routes/guest.js already built server-side) is shown as-is.
      if (err.message === 'ALREADY_PLAYED') {
        setError(t('errors.alreadyPlayed'));
      } else if (err.message === 'NO_ACTIVE_CAMPAIGN') {
        setError(t('errors.noActiveCampaign'));
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    if (persistSession) localStorage.removeItem(storageKey);
    sessionTokenRef.current = null;
    setStatus(null);
    setReviewPending(false);
    setReviewMissed(false);
    setForm(EMPTY_FORM);
    setError('');
    checkCampaign();
  }

  function dismissReview() {
    setReviewPending(false);
  }

  return { view, campaignInfo, form, setForm, error, busy, status, handleSubmit, restart, openReviewLink, reviewPending, reviewMissed, dismissReview, connectionLost };
}
