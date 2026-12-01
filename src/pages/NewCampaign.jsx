import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { Card, Button } from '../components/ui';
import { useAdmin } from '../hooks/useAdmin';
import { useWheelSocket } from '../hooks/useWheelSocket';
import { posToAngle } from '../components/WheelSVG';
import WheelGiftPlanner from '../components/WheelGiftPlanner';
import { MailWriterContext } from '../components/VariantsEditor';
import { CASE_COUNT, isGiftReady } from '../components/giftPlanning';
import SegmentationBuilder from '../components/SegmentationBuilder';
import CampaignFieldsBuilder from '../components/CampaignFieldsBuilder';
import { SALES_FIELD_TYPES, GUEST_FIELD_TYPES } from '../components/fieldTypes';
import EventNameField, { EMPTY_PLACE, placePayload } from '../components/EventNameField';
import DistributionModePicker from '../components/DistributionModePicker';
import { probabilityProblem } from '../components/DynamicCaseFields';
import CampaignOverrides from '../components/CampaignOverrides';
import '../components/wizard-steps.css';
import CampaignRulesConfig, { DEFAULT_RULES_CONFIG } from '../components/CampaignRulesConfig';
import { applyDraftExtras, hasExtras } from '../utils/draftExtras';
import CampaignSettingsForm, { DEFAULT_CAMPAIGN_SETTINGS, settingsFromCampaign } from '../components/CampaignSettingsForm';

// The 12 gifts are defined first and only afterwards dragged onto a case of
// the wheel: `id` is the gift's own fixed position in the list, `caseIndex`
// (0-11, or null while it hasn't been placed yet) is the wheel case it ended
// up on — that's what becomes the campaign slot's slotIndex on submit.
const EMPTY_GIFTS = Array.from({ length: CASE_COUNT }, (_, i) => ({ id: i, caseIndex: null, giftName: '', stock: 0, probability: '', unlimited: false, variantsEnabled: false, variants: [], persoUniqueCode: false, pendingCodes: '', redeemMethod: 'qr', persoDelivery: 'qr', persoSubject: '', persoBody: '', persoAutoDistribute: false }));
// The language the *guest* sees throughout the play flow (form, queue,
// wheel, result screen, reward email) — independent of the admin panel's own
// per-account language (users.language). Defaults to English, matching
// campaigns.language's DB default, so a campaign an admin never touches this
// field for looks exactly like it always has.
const LANGUAGE_OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' },
  { value: 'es', label: 'Español' },
  { value: 'de', label: 'Deutsch' },
];
const STEP_TKEYS = { 1: 'step1Label', 2: 'step2Label', 3: 'step3Label', 4: 'step4Label' };

// Four-step campaign creation wizard: (1) gifts + basic details, same as
// before, (2) customer segmentation categories + the sales rep's own
// "Autres informations" fields (filled in later from Launch/CRM — see
// ProspectCard.jsx), (3) the guest-facing pre-spin form's custom fields
// (GuestFlowScreen.jsx), (4) settings: Google review invite, social media
// invite, AI assistant (CampaignSettingsForm.jsx). Nothing is created until
// step 4's final submit — all four steps' state lives here and is sent
// together in one POST.
export default function NewCampaign() {
  const { t } = useTranslation('admin');
  const STEPS = [1, 2, 3, 4].map((n) => ({ n, label: t(`newCampaign.${STEP_TKEYS[n]}`) }));
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const fromCampaignId = searchParams.get('from');
  const { isAdmin } = useAdmin();
  const [step, setStep] = useState(1);
  const [isTest, setIsTest] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [eventName, setEventName] = useState('');
  const [eventPlace, setEventPlace] = useState(EMPTY_PLACE);
  const [language, setLanguage] = useState('en');
  const [gifts, setGifts] = useState(EMPTY_GIFTS);
  // 'static' = pre-generated sequence (historical way), 'dynamic' = a draw at every spin with probabilities; chosen here, locked at activation
  const [distributionMode, setDistributionMode] = useState('static');
  const dynamic = distributionMode === 'dynamic';
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewAngle, setPreviewAngle] = useState(0);
  const [manualOverride, setManualOverride] = useState(false);
  const [templates, setTemplates] = useState(null);
  const [templateMsg, setTemplateMsg] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [segmentCategories, setSegmentCategories] = useState([]);
  const [salesFields, setSalesFields] = useState([]);
  const [guestFields, setGuestFields] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_CAMPAIGN_SETTINGS);
  // what is typed in the step-4 sections that belong to the campaign itself (social links, reward e-mail, privacy, game rules): sent right after creation
  const [socialLinks, setSocialLinks] = useState({ facebookUrl: '', instagramUrl: '', linkedinUrl: '', xUrl: '' });
  const overridesRef = useRef(null); // { payload, file, initial }
  const rulesRef = useRef(DEFAULT_RULES_CONFIG);
  const { wheelStatus, agentConnected } = useWheelSocket();

  // Mirror the real physical wheel live whenever it's connected — the on-screen
  // cleat should visibly move together with the real one instead of sitting
  // wherever it was last dragged. Manual dragging (below) is only meant as a
  // fallback for when no wheel is connected, or to nudge it back in sync if the
  // operator ever needs to; "Resync with live wheel" clears the override.
  useEffect(() => {
    if (manualOverride) return;
    if (!agentConnected || !wheelStatus) return;
    setPreviewAngle(posToAngle(wheelStatus.currentPos));
  }, [agentConnected, wheelStatus, manualOverride]);

  function handleManualRotate(angle) {
    setManualOverride(true);
    setPreviewAngle(angle);
  }

  const placedCount = gifts.filter((g) => g.caseIndex !== null).length;
  const previewCase = Math.floor((((previewAngle % 360) + 360) % 360) / 30) + 1;

  // Duplicate an existing campaign's slot/gift config — stock always starts
  // at 0 here, adjustable before creating (per roadmap: never a silent copy).
  // Everything else about each gift (redeem method, and for 'perso' its
  // delivery/subject/body/auto-distribute) carries over as-is, so a duplicate
  // is a real duplicate rather than just the gift names.
  useEffect(() => {
    if (!fromCampaignId) return;
    api.getCampaign(fromCampaignId).then((source) => {
      setName(t('newCampaign.copyOfPrefix', { name: source.name }));
      setSettings(settingsFromCampaign(source));
      setDistributionMode(source.distribution_mode === 'dynamic' ? 'dynamic' : 'static');
      applySlotConfig(source.slots.map((s) => ({
        probability: s.probability, unlimited: !!s.unlimited,
        slotIndex: s.slot_index,
        giftName: s.gift_name,
        redeemMethod: s.redeem_method,
        persoDelivery: s.perso_delivery,
        persoSubject: s.perso_subject,
        persoBody: s.perso_body,
        persoAutoDistribute: s.perso_auto_distribute,
      })));
    }).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromCampaignId]);

  useEffect(() => {
    api.listCampaignTemplates().then(setTemplates).catch(() => setTemplates([]));
  }, []);

  // Shared by campaign duplication (full slot config) and "start from
  // template" (giftName only, see campaign_templates) — each incoming slot
  // becomes one gift, already placed on the same case it had in the source,
  // so a duplicate keeps the physical wheel's layout. Any field a caller
  // doesn't provide falls back to EMPTY_GIFTS' default.
  function applySlotConfig(configSlots) {
    setGifts(EMPTY_GIFTS.map((g, i) => {
      const src = configSlots[i];
      if (!src) return g;
      return {
        ...g,
        caseIndex: Number.isInteger(src.slotIndex) && src.slotIndex >= 0 && src.slotIndex < CASE_COUNT ? src.slotIndex : null,
        giftName: src.giftName || '',
        probability: Number(src.probability) ? src.probability : '',
        unlimited: !!src.unlimited,
        redeemMethod: ['code', 'voucher', 'perso'].includes(src.redeemMethod) ? src.redeemMethod : 'qr',
        persoDelivery: src.persoDelivery || 'qr',
        persoSubject: src.persoSubject || '',
        persoBody: src.persoBody || '',
        persoAutoDistribute: !!src.persoAutoDistribute,
      };
    }));
  }

  async function handleUseTemplate(e) {
    const id = e.target.value;
    e.target.value = '';
    if (!id) return;
    try {
      const template = await api.getCampaignTemplate(id);
      applySlotConfig(template.slots);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveTemplate() {
    const configured = gifts.filter((g) => g.giftName.trim() && g.caseIndex !== null);
    if (configured.length === 0) { setError(t('newCampaign.placeGiftBeforeTemplateError')); return; }
    const templateName = window.prompt(t('newCampaign.nameTemplatePrompt'));
    if (!templateName) return;
    setSavingTemplate(true);
    try {
      await api.saveCampaignTemplate(templateName, configured.map((g) => ({ slotIndex: g.caseIndex, giftName: g.giftName })));
      setTemplates(await api.listCampaignTemplates());
      setTemplateMsg(t('newCampaign.templateSavedMsg'));
      setTimeout(() => setTemplateMsg(''), 2000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingTemplate(false);
    }
  }

  function validateStep1() {
    if (!name.trim()) return t('newCampaign.campaignNameRequiredError');
    const placed = gifts.filter((g) => g.caseIndex !== null);
    if (placed.length < CASE_COUNT) return t('newCampaign.placeAllGiftsError', { count: CASE_COUNT, placed: placed.length });
    for (const g of placed) {
      if (!isGiftReady(g, dynamic)) return t('newCampaign.giftNeedsNameStockError', { n: g.caseIndex + 1 });
      if (g.redeemMethod === 'perso' && (!g.persoSubject.trim() || !g.persoBody.trim())) {
        return t('newCampaign.persoNeedsSubjectBodyError', { n: g.caseIndex + 1 });
      }
    }
    if (dynamic) return probabilityProblem(placed.map((g) => ({ n: g.caseIndex + 1, probability: g.probability })), t);
    return '';
  }

  // Saves what has been filled in so far as a draft (a name is enough): the campaign gets its link and QR code at once and
  // the configuration is finished later from the campaign page; everything is checked when the campaign is activated.
  async function handleSaveDraft() {
    if (!name.trim()) { setError(t('newCampaign.campaignNameRequiredError')); setStep(1); return; }
    setError('');
    setSaving(true);
    try {
      const created = await api.createCampaign({
        draft: true, name, description, eventName, eventPlace: placePayload(eventPlace), language, isTest, distributionMode,
        ...(fromCampaignId ? { duplicateOf: fromCampaignId } : {}),
        ...settings, googleReviewUrl: settings.googleReviewUrl.trim(),
        slots: gifts.filter((g) => g.caseIndex !== null && (g.giftName.trim() || Number(g.stock) > 0)).map((g) => ({
          slotIndex: g.caseIndex, giftName: g.giftName, stock: dynamic && g.unlimited ? 0 : (Number(g.stock) || 0),
          ...(dynamic ? { probability: Number(g.probability) || 0, unlimited: !!g.unlimited } : {}),
          redeemMethod: ['code', 'voucher', 'perso'].includes(g.redeemMethod) ? g.redeemMethod : 'qr',
          ...(g.redeemMethod === 'perso' ? { persoDelivery: g.persoDelivery, persoSubject: g.persoSubject, persoBody: g.persoBody, persoAutoDistribute: !!g.persoAutoDistribute } : {}),
        })),
        segmentCategories: segmentCategories.filter((c) => c.name.trim() && (c.options || []).length),
        fields: [
          ...salesFields.filter((f) => f.label.trim()).map((f) => ({ ...f, scope: 'sales' })),
          ...guestFields.filter((f) => f.label.trim()).map((f) => ({ ...f, scope: 'guest' })),
        ],
      });
      await applyAfterCreate(created.id);
      navigate(`/campaigns/${created.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  // Right after the campaign (a draft) exists: gift variants and unique codes, then what was typed in the campaign's own settings sections.
  async function applyAfterCreate(id) {
    const problems = [];
    try { if (hasExtras(gifts)) problems.push(...await applyDraftExtras(api, id, gifts, dynamic)); } catch (e) { problems.push(e.message); }
    const o = overridesRef.current;
    try {
      if (o && JSON.stringify(o.payload) !== JSON.stringify(o.initial)) await api.updateCampaignOverrides(id, o.payload);
      if (Object.values(socialLinks).some((v) => v.trim())) await api.updateCampaignOverrides(id, socialLinks);
      if (o && o.file) await api.uploadCampaignLogo(id, o.file);
    } catch (e) { problems.push(e.message); }
    try { if (JSON.stringify(rulesRef.current) !== JSON.stringify(DEFAULT_RULES_CONFIG)) await api.saveRulesConfig(id, rulesRef.current); } catch (e) { problems.push(e.message); }
    if (problems.length) window.alert(`${t('newCampaign.partialSave')}\n\n${problems.join('\n')}`);
  }

  function goToStep(n) {
    if (n > step && step === 1) {
      const err = validateStep1();
      if (err) { setError(err); return; }
    }
    setError('');
    setStep(n);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const step1Error = validateStep1();
    if (step1Error) { setError(step1Error); setStep(1); return; }
    for (const cat of segmentCategories) {
      if (!cat.name.trim()) { setError(t('newCampaign.categoryNeedsNameError')); setStep(2); return; }
      if ((cat.options || []).length === 0) { setError(t('newCampaign.categoryNeedsOptionError', { name: cat.name })); setStep(2); return; }
    }
    for (const f of [...salesFields, ...guestFields]) {
      if (!f.label.trim()) { setError(t('newCampaign.fieldNeedsLabelError')); return; }
    }
    if (settings.googleReviewMode !== 'off' && !settings.googleReviewUrl.trim()) {
      setError(t('campaignSettings.googleReviewLinkRequiredError')); setStep(4); return;
    }
    if (settings.bookingReviewMode !== 'off' && !settings.bookingReviewUrl.trim()) {
      setError(t('campaignSettings.bookingReviewLinkRequiredError')); setStep(4); return;
    }
    setError('');
    setSaving(true);
    const active = gifts.filter((g) => g.caseIndex !== null);
    try {
      const created = await api.createCampaign({
        name, description, eventName, eventPlace: placePayload(eventPlace), language, isTest, distributionMode,
        ...(fromCampaignId ? { duplicateOf: fromCampaignId } : {}),
        ...settings, googleReviewUrl: settings.googleReviewUrl.trim(),
        slots: active.map(g => ({
          slotIndex: g.caseIndex,
          giftName: g.giftName,
          stock: dynamic && g.unlimited ? 0 : Number(g.stock),
          ...(dynamic ? { probability: Number(g.probability) || 0, unlimited: !!g.unlimited } : {}),
          redeemMethod: ['code', 'voucher', 'perso'].includes(g.redeemMethod) ? g.redeemMethod : 'qr',
          ...(g.redeemMethod === 'perso' ? { persoDelivery: g.persoDelivery, persoSubject: g.persoSubject, persoBody: g.persoBody, persoAutoDistribute: !!g.persoAutoDistribute } : {}),
        })),
        segmentCategories: segmentCategories.filter((c) => c.name.trim() && (c.options || []).length),
        fields: [
          ...salesFields.filter((f) => f.label.trim()).map((f) => ({ ...f, scope: 'sales' })),
          ...guestFields.filter((f) => f.label.trim()).map((f) => ({ ...f, scope: 'guest' })),
        ],
      });
      await applyAfterCreate(created.id);
      navigate(`/campaigns/${created.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('newCampaign.pageTitle')}</h1>
          <p className="page-subtitle">{t('newCampaign.stepOf', { step, total: STEPS.length, label: STEPS[step - 1].label })}</p>
        </div>
      </div>

      <ol className="wiz-steps" aria-label={t('newCampaign.pageTitle')}>
        {STEPS.map((s) => (
          <li key={s.n} className={`wiz-step${s.n === step ? ' on' : s.n < step ? ' done' : ''}`} aria-current={s.n === step ? 'step' : undefined}>
            <span className="wiz-num" aria-hidden="true">
              {s.n < step
                ? <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                : s.n}
            </span>
            <span className="wiz-label">{s.label}</span>
          </li>
        ))}
      </ol>

      {error && <div className="error-banner">{error}</div>}

      <form onSubmit={handleSubmit}>
        {step === 1 && (
          <>
            <Card title={t('newCampaign.campaignDetailsTitle')} className="mt-card">
              <div className="field">
                <label>{t('newCampaign.nameLabel')}</label>
                <input value={name} onChange={e => setName(e.target.value)} placeholder={t('newCampaign.namePlaceholder')} required />
              </div>
              <div className="field">
                <label>{t('newCampaign.descriptionLabel')}</label>
                <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} placeholder={t('newCampaign.descriptionPlaceholder')} />
              </div>
              <EventNameField value={eventName} onChange={setEventName} place={eventPlace} onPlace={setEventPlace} />
              <div className="field">
                <label>{t('newCampaign.guestLanguageLabel')}</label>
                <select value={language} onChange={e => setLanguage(e.target.value)} style={{ width: '100%', padding: '10px 12px', border: '1px solid #E2E8F0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }}>
                  {LANGUAGE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <div style={{ fontSize: 12, color: 'var(--text-light)', marginTop: 4 }}>
                  {t('newCampaign.guestLanguageHint')}
                </div>
              </div>
              {templates && templates.length > 0 && (
                <div className="field">
                  <label>{t('newCampaign.startFromTemplateLabel')}</label>
                  <select defaultValue="" onChange={handleUseTemplate} style={{ width: '100%', padding: '10px 12px', border: '1px solid #E2E8F0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' }}>
                    <option value="">{t('newCampaign.selectTemplatePlaceholder')}</option>
                    {templates.map(tpl => <option key={tpl.id} value={tpl.id}>{tpl.name} {t('newCampaign.templateSlotsSuffix', { count: tpl.slotCount })}</option>)}
                  </select>
                </div>
              )}
              {isAdmin && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', marginTop: 4, padding: '10px 14px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8 }}>
                  <input type="checkbox" checked={isTest} onChange={e => setIsTest(e.target.checked)} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#92400E' }}>{t('newCampaign.testCampaignLabel')}</div>
                    <div style={{ fontSize: 12, color: '#B45309', marginTop: 2 }}>{t('newCampaign.testCampaignDesc')}</div>
                  </div>
                </label>
              )}
            </Card>

            <DistributionModePicker value={distributionMode} onChange={setDistributionMode} />

            <MailWriterContext.Provider value={{ campaignName: name, eventName, language }}>
            <WheelGiftPlanner
              dynamic={dynamic}
              gifts={gifts}
              setGifts={setGifts}
              wheelProps={{ positionAngle: previewAngle, interactive: true, onRotate: handleManualRotate }}
              wheelCaption={(
                <>
                  {agentConnected && !manualOverride
                    ? t('newCampaign.wheelCaptionTracking')
                    : t('newCampaign.wheelCaptionLost')}
                  <div style={{ marginTop: 4 }}>{t('newCampaign.redCleatPointing')} <strong>{t('dashboard.caseLabel', { n: previewCase })}</strong></div>
                  {agentConnected && manualOverride && (
                    <button
                      type="button"
                      onClick={() => setManualOverride(false)}
                      style={{ background: 'none', border: 'none', padding: 0, marginTop: 6, color: '#002881', textDecoration: 'underline', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit' }}
                    >
                      {t('newCampaign.resyncBtn')}
                    </button>
                  )}
                </>
              )}
              headerAction={(
                <>
                  {templateMsg && <span style={{ fontSize: 12, color: 'var(--green-text)', fontWeight: 600 }}>{templateMsg}</span>}
                  <button type="button" onClick={handleSaveTemplate} disabled={savingTemplate} className="btn btn-ghost btn-sm" style={{ cursor: savingTemplate ? 'not-allowed' : 'pointer' }}>
                    {savingTemplate ? t('common.saving') : t('newCampaign.saveAsTemplateBtn')}
                  </button>
                </>
              )}
            />
            </MailWriterContext.Provider>

            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <Button type="button" onClick={() => goToStep(2)} disabled={placedCount < CASE_COUNT}>{t('newCampaign.nextBtn')}</Button>
              <Button type="button" variant="secondary" onClick={() => navigate('/campaigns')}>{t('common.cancel')}</Button>
              <Button type="button" variant="ghost" disabled={saving} onClick={handleSaveDraft}>{t('newCampaign.saveDraftBtn')}</Button>
              {placedCount < CASE_COUNT && (
                <span style={{ alignSelf: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                  {t('newCampaign.placeAllGiftsHint', { count: CASE_COUNT, placed: placedCount })}
                </span>
              )}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <Card title={t('campaignForm.segmentationTitle')} className="mt-card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 14px' }}>
                {t('campaignForm.segmentationDesc')}
              </p>
              <SegmentationBuilder categories={segmentCategories} onChange={setSegmentCategories} />
            </Card>

            <Card title={t('campaignForm.salesFieldsTitle')} className="mt-card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 14px' }}>
                {t('campaignForm.salesFieldsDesc')}
              </p>
              <CampaignFieldsBuilder fields={salesFields} onChange={setSalesFields} fieldTypes={SALES_FIELD_TYPES} />
            </Card>

            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <Button type="button" onClick={() => goToStep(3)}>{t('newCampaign.nextBtn')}</Button>
              <Button type="button" variant="secondary" onClick={() => setStep(1)}>{t('newCampaign.backBtn')}</Button>
              <Button type="button" variant="ghost" disabled={saving} onClick={handleSaveDraft}>{t('newCampaign.saveDraftBtn')}</Button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <Card title={t('campaignForm.guestFormTitle')} className="mt-card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 14px' }}>
                {t('campaignForm.guestFormDesc')}
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                {[t('campaignForm.firstNameLabel'), t('campaignForm.lastNameLabel'), t('campaignForm.emailAddressLabel')].map((label) => (
                  <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8, fontSize: 13, color: '#334155' }}>
                    {label} <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 700, color: 'var(--text-light)' }}>{t('campaignForm.alwaysRequiredBadge')}</span>
                  </div>
                ))}
              </div>
              <CampaignFieldsBuilder fields={guestFields} onChange={setGuestFields} fieldTypes={GUEST_FIELD_TYPES} showRequired />
            </Card>

            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <Button type="button" onClick={() => goToStep(4)}>{t('newCampaign.nextBtn')}</Button>
              <Button type="button" variant="secondary" onClick={() => setStep(2)}>{t('newCampaign.backBtn')}</Button>
              <Button type="button" variant="ghost" disabled={saving} onClick={handleSaveDraft}>{t('newCampaign.saveDraftBtn')}</Button>
            </div>
          </>
        )}

        {step === 4 && <CampaignSettingsForm value={settings} language={language} onChange={(patch) => setSettings((s) => ({ ...s, ...patch }))}
          socialLinks={socialLinks} onSocialLinksChange={(patch) => setSocialLinks((l) => ({ ...l, ...patch }))} />}

        {/* social links, reward e-mail, privacy and game rules of THIS campaign (empty = the account's values from Settings).
            Always mounted, only hidden outside step 4, so what is typed is not lost when going back to a previous step. */}
        <div style={{ display: step === 4 ? 'block' : 'none' }} aria-hidden={step !== 4}>
          <CampaignOverrides onStage={(payload, file) => { overridesRef.current = { payload, file, initial: overridesRef.current ? overridesRef.current.initial : payload }; }} />
          <CampaignRulesConfig onStage={(cfg) => { rulesRef.current = cfg; }} />
        </div>

        {step === 4 && (
          <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
            <Button type="submit" disabled={saving}>{saving ? t('newCampaign.creatingBtn') : t('newCampaign.createCampaignBtn')}</Button>
            <Button type="button" variant="secondary" onClick={() => setStep(3)}>{t('newCampaign.backBtn')}</Button>
            <Button type="button" variant="ghost" disabled={saving} onClick={handleSaveDraft}>{t('newCampaign.saveDraftBtn')}</Button>
          </div>
        )}
      </form>
    </div>
  );
}
