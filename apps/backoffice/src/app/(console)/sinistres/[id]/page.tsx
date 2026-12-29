import Link from 'next/link';
import { act, field, load } from '@/lib/api';
import { displayPhone, formatDateTime, formatXaf } from '@/lib/format';
import { CLAIM_STATUS } from '@/lib/labels';
import { SubmitButton } from '@/components/SubmitButton';
import { Badge, Flash, readParams, type SearchParams } from '@/components/ui';

export const metadata = { title: 'Sinistre' };

const POLICY_STATE: Record<string, string> = {
  pending: 'à payer',
  active: 'à jour',
  grace: 'en période de grâce',
  lapsed: 'expiré',
  cancelled: 'résilié',
};
const day = (date: string | null) => (date ? date.split('-').reverse().join('/') : '—');

async function decide(id: string, form: FormData) {
  'use server';
  const decision = field(form, 'decision') === 'reject' ? 'reject' : 'accept';
  const note = field(form, 'note');
  await act(
    `/sinistres/${id}`,
    decision === 'accept' ? 'Sinistre accepté : le client est prévenu' : 'Refus envoyé au client',
    (api) =>
      api.POST('/v1/insurer/claims/{id}/decision', {
        params: { path: { id } },
        body:
          decision === 'accept'
            ? {
                decision,
                approvedAmount: Number(field(form, 'approvedAmount').replace(/\D/g, '')),
                ...(note ? { note } : {}),
              }
            : { decision, note },
      }),
  );
}

async function markPaid(id: string, form: FormData) {
  'use server';
  await act(`/sinistres/${id}`, 'Versement enregistré : le client est prévenu', (api) =>
    api.POST('/v1/insurer/claims/{id}/paid', {
      params: { path: { id } },
      body: { reference: field(form, 'reference') },
    }),
  );
}

/** Fiche d'un sinistre : contrat, déclaration et photos, puis décision et versement. */
export default async function ClaimPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = await params;
  const { ok, erreur } = await readParams(searchParams);
  const c = await load((api) => api.GET('/v1/insurer/claims/{id}', { params: { path: { id } } }));
  const p = c.policy;
  const [label, tone] = CLAIM_STATUS[c.status]!;
  return (
    <>
      <p className="small">
        <Link href="/sinistres">← Tous les sinistres</Link>
      </p>
      <Flash ok={ok} erreur={erreur} />
      <div className="grid">
        <section className="card panel-head">
          <div>
            <h2 style={{ fontSize: 22, margin: 0 }}>
              {p.plan.name} · {p.insuredName}
            </h2>
            <div className="muted">
              Déclaré le {formatDateTime(c.createdAt)} · sinistre du {day(c.occurredOn)}
            </div>
            <div className="chips" style={{ marginTop: 8 }}>
              <Badge tone={tone}>{label}</Badge>
              <Badge>Contrat {POLICY_STATE[p.state]}</Badge>
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <p className="eyebrow">Montant déclaré</p>
            <div className="price" style={{ fontSize: 22 }} data-testid="claim-amount">
              {formatXaf(c.amount)}
            </div>
            <div className="small muted">Plafond {formatXaf(p.plan.ceiling)}</div>
          </div>
        </section>

        <section className="grid grid-2">
          <div className="card">
            <p className="eyebrow">Déclaration</p>
            <p style={{ whiteSpace: 'pre-wrap' }}>« {c.description} »</p>
            {c.photos.length ? (
              <>
                <div className="gallery">
                  {c.photos.map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt="Photo jointe à la déclaration" />
                    </a>
                  ))}
                </div>
                <p className="small muted">Liens valables 15 minutes</p>
              </>
            ) : (
              <p className="small muted">Aucune photo jointe.</p>
            )}
          </div>
          <div className="card">
            <p className="eyebrow">Contrat</p>
            <dl className="kv">
              <dt>Attestation</dt>
              <dd>{p.certificateNumber ?? '—'}</dd>
              <dt>Assuré</dt>
              <dd>
                {p.insuredName} · {displayPhone(p.insuredPhone)}
              </dd>
              <dt>Souscripteur</dt>
              <dd>{displayPhone(p.holderPhone)}</dd>
              {p.detail ? (
                <>
                  <dt>{p.plan.detailLabel ?? 'Détail'}</dt>
                  <dd>{p.detail}</dd>
                </>
              ) : null}
              <dt>Couvert</dt>
              <dd>
                du {day(p.coveredFrom)} au {day(p.paidUntil)}
              </dd>
              <dt>Couverture</dt>
              <dd>{p.plan.cover}</dd>
            </dl>
          </div>
        </section>

        {c.status === 'submitted' ? (
          <section className="card" style={{ borderColor: 'var(--brand-border)' }}>
            <h2>Décision</h2>
            <form action={decide.bind(null, id)} className="stack">
              <label>
                Indemnité retenue (pour accepter, au plus {formatXaf(p.plan.ceiling)})
                <input
                  name="approvedAmount"
                  inputMode="numeric"
                  defaultValue={Math.min(c.amount, p.plan.ceiling)}
                  data-testid="approved-amount"
                />
              </label>
              <label>
                Message au client (obligatoire pour refuser : le motif)
                <textarea
                  name="note"
                  maxLength={500}
                  placeholder="Ex. franchise déduite, garantie exclue…"
                  data-testid="decision-note"
                />
              </label>
              <div className="chips">
                <SubmitButton
                  variant="trust"
                  name="decision"
                  value="accept"
                  confirm="Accepter ce sinistre avec cette indemnité ?"
                >
                  Accepter
                </SubmitButton>
                <SubmitButton
                  variant="danger"
                  name="decision"
                  value="reject"
                  confirm="Refuser ce sinistre ? Le client recevra le motif."
                >
                  Refuser
                </SubmitButton>
              </div>
            </form>
          </section>
        ) : (
          <section className="card">
            <h2>Décision</h2>
            <dl className="kv">
              <dt>Décidé le</dt>
              <dd>{formatDateTime(c.decidedAt)}</dd>
              {c.approvedAmount ? (
                <>
                  <dt>Indemnité</dt>
                  <dd data-testid="approved">{formatXaf(c.approvedAmount)}</dd>
                </>
              ) : null}
              <dt>Message</dt>
              <dd>{c.decisionNote ?? '—'}</dd>
              {c.paidAt ? (
                <>
                  <dt>Versé le</dt>
                  <dd>
                    {formatDateTime(c.paidAt)} · réf. {c.payoutReference}
                  </dd>
                </>
              ) : null}
            </dl>
          </section>
        )}

        {c.status === 'accepted' ? (
          <section className="card" style={{ borderColor: 'var(--brand-border)' }}>
            <h2>Versement de l'indemnité</h2>
            <p className="small muted">
              Versez {formatXaf(c.approvedAmount ?? 0)} au {displayPhone(p.holderPhone)} par Mobile
              Money depuis le compte de l'assureur, puis saisissez la référence de l'opération.
            </p>
            <form action={markPaid.bind(null, id)} className="stack">
              <label>
                Référence du versement
                <input
                  name="reference"
                  required
                  minLength={3}
                  maxLength={60}
                  placeholder="Ex. MP2612290001"
                  data-testid="payout-reference"
                />
              </label>
              <div className="chips">
                <SubmitButton variant="trust" confirm="Confirmer que l'indemnité est versée ?">
                  Indemnité versée
                </SubmitButton>
              </div>
            </form>
          </section>
        ) : null}
      </div>
    </>
  );
}
