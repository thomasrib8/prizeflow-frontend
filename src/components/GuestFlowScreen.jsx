import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import WheelSVG from './WheelSVG';
import DynamicFieldInput from './DynamicFieldInput';
import { API_BASE } from '../api/client';
import { SocialGlyph } from './SocialIcons';
import { resultCopy, resultTheme } from '../utils/resultScreen';

// Brand names — never translated, "Facebook" reads the same in every
// language this app supports.
const SOCIAL_PLATFORMS = [
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'x', label: 'X' },
];

const fullScreenLayout = {
  position: 'fixed', inset: 0,
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  zIndex: 50, gap: 24, padding: '0 24px', textAlign: 'center',
};

const fullScreenBase = {
  ...fullScreenLayout,
  background: 'linear-gradient(160deg, #0055F8 0%, #266FF9 100%)',
};

// The live queue screen is deliberately a traffic light: red = you have to
// wait, green = you can spin. Solid colors (not gradients) so the change
// between them can be a smooth CSS transition — gradients can't be
// transitioned — with a constant soft highlight layered on top for depth.
const QUEUE_COLORS = { waiting: '#DC2626', active: '#16A34A' };
const queueScreenStyle = (state) => ({
  ...fullScreenLayout,
  backgroundColor: QUEUE_COLORS[state],
  backgroundImage: 'radial-gradient(circle at 50% 28%, rgba(255,255,255,0.20), rgba(255,255,255,0) 62%)',
  transition: 'background-color 0.6s ease',
});

// How long the optional "leave a Google review" screen stays up when it's
// placed BEFORE the game, if the guest neither taps the review button nor
// skips it. Google forbids conditioning a game or reward on leaving a
// review, so this can never block anyone: it just times out into the game.
const REVIEW_GATE_SECONDS = 15;
const REVIEW_OPENED_SAFETY_SECONDS = 180;

const SWIPE_CLOSE_THRESHOLD = 80; // px a 3-finger touch must travel downward to close

function averageTouchY(touches) {
  let sum = 0;
  for (let i = 0; i < touches.length; i++) sum += touches[i].clientY;
  return sum / touches.length;
}

// The optional pre-game review invite. The review page always opens in a
// NEW tab (a plain target=_blank link — the most reliable way to avoid
// popup blockers) so this game tab, and the guest's place in line, stays
// put. Not tapped: moves on by itself after REVIEW_GATE_SECONDS (with no
// visible countdown). Tapped: the timer stops (nothing should change under
// someone who's busy writing a review) and the guest continues as soon as
// they come back to this tab.
// links: [{ kind: 'google' | 'booking', url }] — one platform (the usual case) or both, the guest then picks the one they want.
function ReviewGate({ links, onContinue, t }) {
  const choice = links.length > 1;
  const only = links[0];
  const [opened, setOpened] = useState(false);
  const continueRef = useRef(onContinue);
  continueRef.current = onContinue;

  useEffect(() => {
    if (opened) return undefined;
    const t = setTimeout(() => continueRef.current(), REVIEW_GATE_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [opened]);

  useEffect(() => {
    if (!opened) return undefined;
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') continueRef.current();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    // No button to fall back on once the review page is open, so if a
    // browser never reports the guest coming back, don't leave them stuck
    // on this screen forever: the game screen is where they'd land on
    // return anyway.
    const safety = setTimeout(() => continueRef.current(), REVIEW_OPENED_SAFETY_SECONDS * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearTimeout(safety);
    };
  }, [opened]);

  const title = choice ? t('reviewGate.titleChoice') : only.kind === 'booking' ? t('reviewGate.titleBooking') : t('reviewGate.title');
  const label = (l) => {
    if (choice) return l.kind === 'booking' ? t('reviewGate.leaveBooking') : t('reviewGate.leaveGoogle');
    if (!opened) return t('reviewGate.leaveReview');
    return l.kind === 'booking' ? t('reviewGate.leaveBookingAgain') : t('reviewGate.leaveReviewAgain');
  };

  return (
    <div style={fullScreenBase} key="review-gate">
      <style>{`@keyframes reviewFadeIn { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: 440, animation: 'reviewFadeIn 0.4s ease' }}>
        <div style={{ fontSize: 44, letterSpacing: 4 }}>⭐⭐⭐⭐⭐</div>
        <div style={{ color: 'white', fontSize: 'clamp(26px, 7vw, 36px)', fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>
          {title}
        </div>
        <div style={{ color: 'rgba(255,255,255,0.9)', fontSize: 15, lineHeight: 1.5 }}>
          {t('reviewGate.body')}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'stretch', width: choice ? '100%' : 'auto', maxWidth: 320 }}>
          {links.map((l) => (
            <a
              key={l.kind}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpened(true)}
              style={{
                display: 'inline-block', background: 'white', color: '#002881', textDecoration: 'none', borderRadius: 12, textAlign: 'center',
                padding: '15px 30px', fontSize: 17, fontWeight: 800, fontFamily: 'inherit', boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
              }}
            >{label(l)}</a>
          ))}
        </div>

        {opened ? (
          <div style={{ color: 'white', fontSize: 15, fontWeight: 600, lineHeight: 1.5 }}>
            {t('reviewGate.openedNote')}
          </div>
        ) : (
          <button onClick={onContinue} style={{
            background: 'none', color: 'white', border: 'none', textDecoration: 'underline', fontSize: 14, fontWeight: 600,
            cursor: 'pointer', fontFamily: 'inherit', padding: 8,
          }}>{t('reviewGate.skip')}</button>
        )}
      </div>
    </div>
  );
}

/// Renders the guest queue experience for a given useGuestFlow() state.
/// Shared by the public per-guest page (Guest.jsx) and the staff-triggered
/// kiosk overlay (LaunchCampaign.jsx) — onClose is only passed by the kiosk,
/// which needs a way to back out of the full-screen overlay. Guests aren't
/// meant to see an exit, so it's deliberately not obvious: a hover-only
/// button tucked in the bottom-right corner on desktop, a 3-finger swipe
/// down on touch devices.
export default function GuestFlowScreen({
  view, campaignInfo, form, setForm, error, busy, status, onSubmit, onRestart, onClose,
  onOpenReview, reviewPending = false, reviewMissed = false, onDismissReview,
}) {
  // Pinned to the CAMPAIGN's own language, not the global i18next language
  // (see useGuestFlow.js for why — the admin panel's own UI language, set
  // globally in Phase 2, must never bleed into a guest overlay for a
  // different-language campaign, and vice versa).
  const { t } = useTranslation('translation', { lng: campaignInfo?.language || 'en' });
  const [hoveringCorner, setHoveringCorner] = useState(false);
  const [reviewClicked, setReviewClicked] = useState(false);
  const [bookingClicked, setBookingClicked] = useState(false);

  // Built inside the component (not a module-level const) so the display
  // text follows the campaign's language, keyed the same way as before by
  // the backend's stable retryMessage code (see hub.js/guestQueue.js).
  const RETRY_MESSAGES = {
    SPIN_ABNORMAL_STOP: t('queue.retry.abnormalStop'),
    SPIN_TOO_WEAK: t('queue.retry.tooWeak'),
    SPIN_TOO_SHORT: t('queue.retry.tooShort'),
  };

  // Reset the "thanks for reviewing" note once a new guest's form appears
  // (kiosk mode cycles through multiple guests in one overlay session).
  useEffect(() => {
    if (view === 'form') setReviewClicked(false);
  }, [view]);

  useEffect(() => {
    if (!onClose) return undefined;
    let startY = null;

    function handleTouchStart(e) {
      startY = e.touches.length === 3 ? averageTouchY(e.touches) : null;
    }
    function handleTouchMove(e) {
      if (startY === null || e.touches.length !== 3) return;
      if (averageTouchY(e.touches) - startY > SWIPE_CLOSE_THRESHOLD) {
        startY = null;
        onClose();
      }
    }
    function handleTouchEnd() { startY = null; }

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
    };
  }, [onClose]);

  const cornerCloseZone = onClose && (
    <div
      onMouseEnter={() => setHoveringCorner(true)}
      onMouseLeave={() => setHoveringCorner(false)}
      style={{
        position: 'fixed', bottom: 0, right: 0, width: 120, height: 120, zIndex: 60,
        display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', padding: 18,
      }}
    >
      <button
        onClick={onClose}
        style={{
          background: 'rgba(255,255,255,0.95)', color: '#03041A', border: '1px solid #E2E8F0',
          borderRadius: 8, padding: '7px 14px', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
          boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
          opacity: hoveringCorner ? 1 : 0, pointerEvents: hoveringCorner ? 'auto' : 'none',
          transition: 'opacity 0.2s ease',
        }}
      >Close</button>
    </div>
  );

  if (view === 'loading') {
    return <div style={fullScreenBase}>{cornerCloseZone}<div style={{ color: 'white' }}>{t('common.loading')}</div></div>;
  }

  if (view === 'waiting') {
    return (
      <div style={fullScreenBase}>
        {cornerCloseZone}
        <div style={{ color: 'white', maxWidth: 420, lineHeight: 1.4 }}>
          {campaignInfo && campaignInfo.name && <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.7, marginBottom: 10 }}>{campaignInfo.name}</div>}
          <div style={{ fontSize: 22, fontWeight: 800 }}>{t('common.waitingCampaign')}</div>
          <div style={{ fontSize: 15, opacity: 0.8, marginTop: 10 }}>{t('common.waitingCampaignHint')}</div>
        </div>
      </div>
    );
  }

  if (view === 'no_campaign') {
    return (
      <div style={fullScreenBase}>
        {cornerCloseZone}
        <div style={{ color: 'white', fontSize: 20, fontWeight: 700, maxWidth: 420 }}>
          {t('common.noCampaign')}
        </div>
      </div>
    );
  }

  if (view === 'expired') {
    const expiredMessage =
      status?.status === 'skipped'
        ? t('expired.skipped')
        : status?.status === 'cancelled'
        ? t('expired.cancelled')
        : status?.retryMessage === 'SEQUENCE_EXHAUSTED'
        ? t('expired.noGifts')
        : status?.retryMessage === 'Wheel agent is not connected'
        ? t('expired.wheelOffline')
        : t('expired.timedOut');
    return (
      <div style={fullScreenBase}>
        {cornerCloseZone}
        <div style={{ color: 'white', fontSize: 20, fontWeight: 700, maxWidth: 420, lineHeight: 1.4 }}>
          {expiredMessage}
        </div>
        <button onClick={onRestart} style={{
          background: 'white', color: '#002881', border: 'none', borderRadius: 10,
          padding: '13px 28px', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
        }}>{t('expired.tryAgain')}</button>
      </div>
    );
  }

  // Pre-game Google review invite — sits on top of whatever the queue
  // state is (the guest is already in line server-side), and only after the
  // expired check above so a cancelled/skipped guest isn't held here.
  // Before the game: Google, Booking, or both on the same page (the guest picks the one they want).
  const gateLinks = [
    campaignInfo?.googleReviewRequired && campaignInfo?.googleReviewPosition === 'before' && campaignInfo?.googleReviewUrl && { kind: 'google', url: campaignInfo.googleReviewUrl },
    campaignInfo?.bookingReviewRequired && campaignInfo?.bookingReviewPosition === 'before' && campaignInfo?.bookingReviewUrl && { kind: 'booking', url: campaignInfo.bookingReviewUrl },
  ].filter(Boolean);
  if (view === 'queue' && reviewPending && gateLinks.length && onDismissReview) {
    return <ReviewGate links={gateLinks} onContinue={onDismissReview} t={t} />;
  }

  if (view === 'queue' && status) {
    if (status.status === 'done') {
      const result = status.result || {};
      // 'before' campaigns already showed the invite ahead of the game
      // (ReviewGate) — only 'after' ones (the default) show it here, plus a
      // 'before' one the guest skipped by spinning the wheel straight away (reviewMissed).
      const showReviewInvite = !!campaignInfo?.googleReviewRequired && !!campaignInfo?.googleReviewUrl
        && (campaignInfo?.googleReviewPosition !== 'before' || reviewMissed);
      const showBookingInvite = !!campaignInfo?.bookingReviewRequired && !!campaignInfo?.bookingReviewUrl
        && (campaignInfo?.bookingReviewPosition !== 'before' || reviewMissed);
      const bothInvites = showReviewInvite && showBookingInvite; // one box, two buttons: the guest picks Google or Booking
      const activeSocialLinks = SOCIAL_PLATFORMS.filter((p) => campaignInfo?.socialLinks?.[p.key]);
      const showSocialInvite = !!campaignInfo?.socialMediaRequired && activeSocialLinks.length > 0;
      const copy = resultCopy(campaignInfo?.resultScreen, { firstName: status.firstName, giftName: result.giftName, t });
      const th = resultTheme(campaignInfo?.resultScreen?.bgColor);
      return (
        <div style={{ ...fullScreenBase, background: th.background }} key="done">
          {cornerCloseZone}
          <style>{`
            @keyframes fadeIn { from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:translateY(0)} }
            @keyframes confetti { 0%{transform:translateY(0) rotate(0)} 100%{transform:translateY(-20px) rotate(15deg)} }
          `}</style>
          <div style={{ fontSize: 56, animation: 'confetti 0.6s ease-in-out infinite alternate' }}>{copy.emoji}</div>
          <div style={{ color: th.text, maxWidth: 480, animation: 'fadeIn 0.4s ease' }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: th.accent, letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 12 }}>
              {copy.title}
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.4, whiteSpace: 'pre-line' }}>
              {copy.message}
            </div>
            {(!!result.isTest || copy.gift) && (
              <div style={{ marginTop: 20, fontSize: 32, fontWeight: 900, letterSpacing: '-0.02em', color: th.accent }}>
                {result.giftName}
              </div>
            )}
          </div>
          {!!result.isTest && <WheelSVG positionAngle={0} size={180} />}

          {copy.button && (
            <a
              href={copy.button.url}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                marginTop: 12, background: th.btnBg, color: th.btnText, textDecoration: 'none', borderRadius: 10,
                padding: '12px 24px', fontSize: 15, fontWeight: 700, fontFamily: 'inherit', display: 'inline-block', maxWidth: 420,
              }}
            >{copy.button.label}</a>
          )}

          {/* Purely optional — the gift is already won, this never gates or
              delays anything. Google's review policies forbid conditioning
              any reward on leaving a review, even as an unverified gate. */}
          {bothInvites && (
            <div style={{
              marginTop: 12, padding: '16px 20px', borderRadius: 14,
              background: th.panel, maxWidth: 420,
            }}>
              <div style={{ color: th.text, fontSize: 15, fontWeight: 600, marginBottom: 12 }}>
                {t('result.reviewChoiceInvite')}
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                {[
                  { key: 'google', clicked: reviewClicked, open: () => { onOpenReview(); setReviewClicked(true); }, label: t('result.reviewGoogleBtn') },
                  { key: 'booking', clicked: bookingClicked, open: () => { window.open(campaignInfo.bookingReviewUrl, '_blank', 'noopener'); setBookingClicked(true); }, label: t('result.reviewBookingBtn') },
                ].map((b) => (
                  <button
                    key={b.key}
                    onClick={b.open}
                    style={{
                      background: b.clicked ? th.mutedBtn : th.btnBg,
                      color: b.clicked ? th.mutedText : th.btnText, border: 'none', borderRadius: 10,
                      padding: '11px 22px', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >{b.clicked ? t('result.reviewThanks') : b.label}</button>
                ))}
              </div>
            </div>
          )}

          {showReviewInvite && !bothInvites && (
            <div style={{
              marginTop: 12, padding: '16px 20px', borderRadius: 14,
              background: th.panel, maxWidth: 420,
            }}>
              <div style={{ color: th.text, fontSize: 15, fontWeight: 600, marginBottom: 12 }}>
                {t('result.reviewInvite')}
              </div>
              <button
                onClick={() => { onOpenReview(); setReviewClicked(true); }}
                style={{
                  background: reviewClicked ? th.mutedBtn : th.btnBg,
                  color: reviewClicked ? th.mutedText : th.btnText, border: 'none', borderRadius: 10,
                  padding: '11px 22px', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                }}
              >{reviewClicked ? t('result.reviewThanks') : t('result.reviewLeave')}</button>
            </div>
          )}

          {/* Booking.com review — same optional, non-blocking invite as the Google one (both on: the single box above). */}
          {showBookingInvite && !bothInvites && (
            <div style={{
              marginTop: 12, padding: '16px 20px', borderRadius: 14,
              background: th.panel, maxWidth: 420,
            }}>
              <div style={{ color: th.text, fontSize: 15, fontWeight: 600, marginBottom: 12 }}>
                {t('result.bookingInvite')}
              </div>
              <button
                onClick={() => { window.open(campaignInfo.bookingReviewUrl, '_blank', 'noopener'); setBookingClicked(true); }}
                style={{
                  background: bookingClicked ? th.mutedBtn : th.btnBg,
                  color: bookingClicked ? th.mutedText : th.btnText, border: 'none', borderRadius: 10,
                  padding: '11px 22px', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                }}
              >{bookingClicked ? t('result.reviewThanks') : t('result.reviewLeave')}</button>
            </div>
          )}

          {/* Same non-blocking, purely optional treatment as the review
              invite above — only platforms with a link actually set ever
              show a button (see Settings.jsx's Social media tab). */}
          {showSocialInvite && (
            <div style={{
              marginTop: 12, padding: '16px 20px', borderRadius: 14,
              background: th.panel, maxWidth: 420,
            }}>
              <div style={{ color: th.text, fontSize: 15, fontWeight: 600, marginBottom: 12 }}>
                {t('result.socialInvite')}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                {activeSocialLinks.map((p) => (
                  <a
                    key={p.key}
                    href={campaignInfo.socialLinks[p.key]}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      background: th.btnBg, color: th.btnText, textDecoration: 'none', borderRadius: 10,
                      padding: '11px 18px', fontSize: 14, fontWeight: 700, fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 7,
                    }}
                  >
                    <SocialGlyph name={p.key} size={16} /> {p.label}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    // Waiting (red) and active (green) share ONE wrapper element on
    // purpose — same type, same position, same key — so React keeps the
    // DOM node alive across the status change and the background color
    // actually animates instead of the whole screen being swapped out.
    if (status.status === 'waiting' || status.status === 'active') {
      const isWaiting = status.status === 'waiting';
      return (
        <div style={queueScreenStyle(status.status)} key="queue-live">
          {cornerCloseZone}
          <style>{`
            @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
            @keyframes turnPulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.06); } }
            @keyframes queueFadeIn { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }
          `}</style>

          {isWaiting ? (
            <div key="waiting-content" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, animation: 'queueFadeIn 0.4s ease' }}>
              <img
                src="/stop-hand.svg"
                alt="Stop"
                style={{ width: 'min(52vw, 220px)', height: 'auto', filter: 'drop-shadow(0 14px 28px rgba(0,0,0,0.30))' }}
              />
              <div style={{ color: 'white', fontSize: 'clamp(30px, 8vw, 46px)', fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.1, maxWidth: 480 }}>
                {t('queue.waitTitle')}
              </div>
              <div style={{ color: 'white', fontSize: 'clamp(18px, 5vw, 24px)', fontWeight: 700, maxWidth: 420, lineHeight: 1.35, textWrap: 'balance' }}>
                {t('queue.positionPrefix')} <span style={{ background: 'rgba(0,0,0,0.25)', padding: '2px 12px', borderRadius: 10, whiteSpace: 'nowrap' }}>#{status.position + 1}</span> {t('queue.positionSuffix')}
              </div>
              <div style={{ color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: 500, maxWidth: 360, lineHeight: 1.5 }}>
                {status.activeFirstName ? t('queue.activePlaying', { name: status.activeFirstName }) : ''}
                {t('queue.keepOpen')}
              </div>
            </div>
          ) : (
            <div key="active-content" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, animation: 'queueFadeIn 0.4s ease' }}>
              {status.retryMessage && RETRY_MESSAGES[status.retryMessage] && (
                <div style={{ fontSize: 14, fontWeight: 600, color: 'white', background: 'rgba(0,0,0,0.28)', padding: '10px 18px', borderRadius: 20, maxWidth: 420, lineHeight: 1.4 }}>
                  {RETRY_MESSAGES[status.retryMessage]}
                </div>
              )}
              {status.suspended ? (
                <>
                  <div style={{ color: 'white', fontSize: 'clamp(26px, 7vw, 38px)', fontWeight: 800, lineHeight: 1.15, maxWidth: 460 }}>{t('queue.suspendedTitle')}</div>
                  <div style={{ color: 'rgba(255,255,255,0.9)', fontSize: 16, fontWeight: 500, maxWidth: 380, lineHeight: 1.5 }}>{t('queue.suspendedBody')}</div>
                </>
              ) : !status.launched ? (
                <>
                  <div style={{ color: 'white', fontSize: 'clamp(22px, 6vw, 32px)', fontWeight: 800, letterSpacing: '0.02em', textTransform: 'uppercase' }}>
                    {t('queue.yourTurn')}
                  </div>
                  <div style={{
                    color: 'white', fontSize: 'clamp(48px, 15vw, 104px)', fontWeight: 900, letterSpacing: '-0.03em',
                    lineHeight: 1.0, textTransform: 'uppercase', maxWidth: 720, textShadow: '0 6px 24px rgba(0,0,0,0.25)',
                    animation: 'turnPulse 1.4s ease-in-out infinite',
                  }}>
                    {t('queue.spinTheWheel')}
                  </div>
                </>
              ) : (
                <>
                  <img src="/logo-menu.svg" alt="" style={{ width: 84, height: 84, animation: 'spin 1.2s linear infinite' }} />
                  <div style={{ color: 'white', fontSize: 16, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                    {t('queue.pleaseWait')}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      );
    }
  }

  // Joined but the first status poll hasn't come back yet (or a resumed
  // session is still being looked up) — without this the form below would
  // flash for a moment right after submitting.
  if (view === 'queue') {
    return <div style={fullScreenBase}>{cornerCloseZone}<div style={{ color: 'white' }}>{t('common.loading')}</div></div>;
  }

  // ── Form ────────────────────────────────────────────────────────────────
  return (
    <div style={{
      position: 'fixed', inset: 0, background: '#F8FAFC',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50,
    }}>
      {cornerCloseZone}
      <div style={{
        background: 'white', borderRadius: 20, padding: 'clamp(24px, 6vw, 44px)', width: 460, maxWidth: '94vw',
        maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 30px 80px rgba(0,0,0,0.15)',
      }}>
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <img
            src={campaignInfo?.guestFormLogoUrl ? `${API_BASE}${campaignInfo.guestFormLogoUrl}` : '/logo.svg'}
            alt=""
            style={{ maxWidth: 220, maxHeight: 88, width: 'auto', height: 'auto', marginBottom: 16, objectFit: 'contain' }}
          />
          <h1 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 6px', color: '#0F172A' }}>{t('form.title')}</h1>
          <p style={{ fontSize: 14, color: '#64748B', margin: 0 }}>{t('form.subtitle')}</p>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <form onSubmit={onSubmit}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>{t('form.firstName')}</label>
              <input required value={form.firstName} onChange={e => setForm({ ...form, firstName: e.target.value })} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>{t('form.lastName')}</label>
              <input required value={form.lastName} onChange={e => setForm({ ...form, lastName: e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label>{t('form.email')}</label>
            <input type="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
          </div>

          {/* Fully customizable per campaign (see routes/campaigns.js's
              campaign_fields, scope='guest') — firstName/lastName/email
              above are the only fields that are always present and required.
              selectPlaceholder is the one bit of fixed chrome this shared
              component owns itself (its field label/options are the admin's
              own text, never translated) — see DynamicFieldInput.jsx. */}
          {(campaignInfo?.guestFields || []).map((f) => (
            <DynamicFieldInput
              key={f.id}
              field={f}
              value={form.customFields[f.label]}
              onChange={(v) => setForm({ ...form, customFields: { ...form.customFields, [f.label]: v } })}
              selectPlaceholder={t('form.selectPlaceholder')}
            />
          ))}

          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 12, color: '#64748B', cursor: 'pointer', margin: '12px 0 20px', lineHeight: 1.5 }}>
            <input type="checkbox" checked={form.consent} onChange={e => setForm({ ...form, consent: e.target.checked })} style={{ marginTop: 2, flexShrink: 0 }} />
            {campaignInfo?.rulesPath ? (
              // ticking the box means accepting the game rules: the link opens them in a new tab without ticking or unticking
              <span>
                {t('form.consentRulesBefore')}
                <a href={`${window.location.origin}${campaignInfo.rulesPath}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: '#475569', textDecoration: 'underline' }}>{t('form.consentRulesLink')}</a>
                {t('form.consentRulesAfter')}
              </span>
            ) : t('form.consent')}
          </label>
          {/* Optional, separate marketing opt-in (only when the account turned it on) +
              the account's own privacy-policy link. Both come from the campaign info. */}
          {campaignInfo?.marketingConsentEnabled && (
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 12, color: '#64748B', cursor: 'pointer', margin: '-8px 0 14px', lineHeight: 1.5 }}>
              <input type="checkbox" checked={!!form.marketingConsent} onChange={e => setForm({ ...form, marketingConsent: e.target.checked })} style={{ marginTop: 2, flexShrink: 0 }} />
              <span>{t('form.marketingConsent', { company: campaignInfo.companyName || t('form.theOrganizer') })}</span>
            </label>
          )}
          {campaignInfo?.privacyPolicyUrl && (
            <div style={{ fontSize: 12, margin: '-8px 0 18px' }}>
              <a href={campaignInfo.privacyPolicyUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#64748B', textDecoration: 'underline' }}>{t('form.privacyLink')}</a>
            </div>
          )}
          <button type="submit" disabled={busy} style={{
            width: '100%', background: '#09B2FD', color: '#03041A', border: 'none',
            borderRadius: 10, padding: '15px', fontSize: 15, fontWeight: 700,
            cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.5 : 1,
            fontFamily: 'inherit', letterSpacing: '0.02em',
          }}>
            {busy ? t('form.submitBusy') : t('form.submitIdle')}
          </button>
          {/* the published game rules (built when the campaign started); relative, so the cloud and the offline box each serve their own copy */}
          {campaignInfo?.rulesPath && (
            <div style={{ textAlign: 'center', marginTop: 14, fontSize: 12 }}>
              <a href={`${window.location.origin}${campaignInfo.rulesPath}`} target="_blank" rel="noopener noreferrer" style={{ color: '#94A3B8', textDecoration: 'underline' }}>{t('form.rulesLink')}</a>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
