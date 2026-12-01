import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { Button, GiftPill } from './ui';
import './dynamic-distribution.css';

// Running "gestion statique" campaign -> "gestion dynamique", SAME QR code. A new campaign takes over the link with the probabilities typed
// here and the stocks that are left; this one ends (its results stay). The stock shown is the one at the opening of this window: gifts
// handed out meanwhile are taken off by the server, so the new campaign never counts a unit that already left.
export default function SwitchToDynamicModal({ campaign, onClose, onDone }) {
  const { t } = useTranslation('admin');
  const slots = (campaign.slots || []).filter((s) => s.stock_initial > 0 || String(s.gift_name || '').trim());
  const [name, setName] = useState(t('switchDynamic.defaultName', { name: campaign.name }));
  const [rows, setRows] = useState(() => Object.fromEntries(slots.map((s) => [s.slot_index, {
    probability: '', unlimited: false, stock: String(s.stock_remaining), seen: s.stock_remaining,
  }])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (i, patch) => setRows({ ...rows, [i]: { ...rows[i], ...patch } });
  const num = (v) => Number(String(v).replace(',', '.'));
  const cents = (v) => Math.round(num(v) * 100);
  const total = slots.reduce((a, s) => a + (String(rows[s.slot_index].probability).trim() === '' ? NaN : cents(rows[s.slot_index].probability)), 0);
  const probOk = slots.every((s) => { const v = rows[s.slot_index].probability; return String(v).trim() !== '' && num(v) >= 0 && num(v) <= 100; });
  const stockOk = slots.every((s) => { const r = rows[s.slot_index]; return r.unlimited || s.variants_enabled || (/^\d+$/.test(String(r.stock).trim())); });
  const valid = probOk && stockOk && Number.isFinite(total) && total === 10000 && name.trim() !== '';
  const pts = (n) => (Math.round(n * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });

  async function submit(e) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true); setError('');
    try {
      const out = await api.switchCampaignToDynamic(campaign.id, {
        name: name.trim(),
        cases: slots.map((s) => {
          const r = rows[s.slot_index];
          return {
            slotIndex: s.slot_index, probability: cents(r.probability) / 100, unlimited: !!r.unlimited,
            ...(s.variants_enabled || r.unlimited ? {} : { stock: Number(String(r.stock).trim()), seenRemaining: r.seen }),
          };
        }),
      });
      onDone(out);
    } catch (err) {
      setError(t(`switchDynamic.err.${err.code}`, { defaultValue: err.message }));
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay">
      <form className="modal-card" style={{ '--modal-w': '640px' }} onSubmit={submit}>
        <h3 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 700 }}>{t('switchDynamic.title')}</h3>
        <p className="dyn-note" style={{ marginTop: 0 }}>{t('switchDynamic.intro')}</p>
        <ul className="dyn-note" style={{ margin: '0 0 10px', paddingLeft: 18 }}>
          <li>{t('switchDynamic.pointQr')}</li>
          <li>{t('switchDynamic.pointOld')}</li>
          <li>{t('switchDynamic.pointPlayers')}</li>
          <li>{t('switchDynamic.pointQueue')}</li>
        </ul>
        <div className="field" style={{ margin: '0 0 10px' }}>
          <label htmlFor="switch-dyn-name">{t('switchDynamic.nameLabel')}</label>
          <input id="switch-dyn-name" type="text" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </div>
        <div style={{ maxHeight: '44vh', overflowY: 'auto', margin: '4px 0 8px' }}>
          <table className="data-table dyn-table">
            <thead>
              <tr>
                <th>{t('campaignDetail.tableCase')}</th><th>{t('common.gift')}</th>
                <th className="num">{t('switchDynamic.colStock')}</th><th>{t('switchDynamic.colUnlimited')}</th><th className="num">{t('switchDynamic.colProbability')}</th>
              </tr>
            </thead>
            <tbody>
              {slots.map((s) => {
                const r = rows[s.slot_index];
                const canUnlimit = !s.variants_enabled && !s.perso_unique_code;
                return (
                  <tr key={s.slot_index}>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>{s.slot_index + 1}</td>
                    <td><GiftPill slotIndex={s.slot_index} name={s.gift_name} />{s.stock_remaining === 0 && !r.unlimited && <div className="dyn-note" style={{ margin: '2px 0 0' }}>{t('switchDynamic.exhausted')}</div>}</td>
                    <td className="num">
                      {s.variants_enabled ? <span className="dyn-note">{t('switchDynamic.byVariants', { n: s.stock_remaining })}</span>
                        : r.unlimited ? '—'
                          : <input type="number" min="0" step="1" inputMode="numeric" aria-label={`${t('switchDynamic.colStock')} ${s.slot_index + 1}`}
                            value={r.stock} onChange={(e) => set(s.slot_index, { stock: e.target.value })} style={{ width: 76, textAlign: 'right' }} />}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {canUnlimit && <input type="checkbox" aria-label={`${t('switchDynamic.colUnlimited')} ${s.slot_index + 1}`} checked={r.unlimited} onChange={(e) => set(s.slot_index, { unlimited: e.target.checked })} />}
                    </td>
                    <td className="num">
                      <input type="number" min="0" max="100" step="0.01" inputMode="decimal" aria-label={`${t('switchDynamic.colProbability')} ${s.slot_index + 1}`}
                        value={r.probability} onChange={(e) => set(s.slot_index, { probability: e.target.value })} style={{ width: 80, textAlign: 'right' }} /> %
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p style={{ margin: '4px 0 6px', fontWeight: 700, color: Number.isFinite(total) && total === 10000 ? '#166534' : 'var(--red-text)' }}>
          {t('dynamic.editProbTotal', { n: Number.isFinite(total) ? pts(total / 100) : '—' })}
          {!(Number.isFinite(total) && total === 10000) && <span style={{ fontWeight: 500 }}> · {t('dynamic.editProbTotalHint')}</span>}
        </p>
        <p className="dyn-note" style={{ margin: '0 0 12px' }}>{t('switchDynamic.stockNote')}</p>
        {error && <div className="error-banner" style={{ marginBottom: 10 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={busy || !valid}>{busy ? t('common.saving') : t('switchDynamic.confirm')}</Button>
        </div>
      </form>
    </div>
  );
}
