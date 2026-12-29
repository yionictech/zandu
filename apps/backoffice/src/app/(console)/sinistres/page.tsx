import Link from 'next/link';
import { load } from '@/lib/api';
import { displayPhone, formatDateTime, formatXaf } from '@/lib/format';
import { CLAIM_STATUS } from '@/lib/labels';
import {
  Badge,
  Empty,
  Flash,
  PageHeader,
  Tabs,
  readParams,
  type SearchParams,
} from '@/components/ui';

export const metadata = { title: 'Sinistres' };

const VIEWS = [
  ['submitted', 'À instruire'],
  ['accepted', 'À régler'],
  ['paid', 'Indemnisés'],
  ['rejected', 'Refusés'],
] as const;
type View = (typeof VIEWS)[number][0];

/**
 * Espace assureur : les sinistres déclarés dans l'appli, à instruire d'abord. L'assureur accepte
 * (montant retenu) ou refuse en motivant, puis confirme le versement fait par Mobile Money.
 */
export default async function ClaimsPage({ searchParams }: { searchParams: SearchParams }) {
  const { one, ok, erreur } = await readParams(searchParams);
  const view = (VIEWS.find(([v]) => v === one('vue'))?.[0] ?? 'submitted') as View;
  const [overview, claims] = await Promise.all([
    load((api) => api.GET('/v1/insurer/overview')),
    load((api) => api.GET('/v1/insurer/claims', { params: { query: { status: view } } })),
  ]);
  const c = overview.claims;
  const counts: Record<View, number> = {
    submitted: c.submitted,
    accepted: c.accepted,
    paid: c.paid,
    rejected: c.rejected,
  };
  return (
    <>
      <PageHeader
        title="Sinistres"
        subtitle={`${overview.insurer} · contrats distribués par Zandu`}
      />
      <Flash ok={ok} erreur={erreur} />
      <section className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="card kpi">
          <span className="label">Contrats couverts</span>
          <span className="value" data-testid="kpi-active">
            {overview.policies.active}
          </span>
          <span className="note">
            {overview.policies.grace} en période de grâce · {overview.policies.pending} à payer
          </span>
        </div>
        <div className="card kpi">
          <span className="label">À instruire</span>
          <span className="value" data-testid="kpi-submitted">
            {c.submitted}
          </span>
          <span className="note">déclarations en attente de décision</span>
        </div>
        <div className="card kpi">
          <span className="label">À régler</span>
          <span className="value">{formatXaf(c.toPay)}</span>
          <span className="note">{c.accepted} sinistre(s) accepté(s) non versé(s)</span>
        </div>
        <div className="card kpi">
          <span className="label">Indemnités versées</span>
          <span className="value">{formatXaf(c.paidTotal)}</span>
          <span className="note">{c.paid} sinistre(s) réglé(s)</span>
        </div>
      </section>
      <Tabs
        items={VIEWS.map(([v, label]) => ({
          href: `/sinistres?vue=${v}`,
          label,
          active: v === view,
          count: counts[v],
        }))}
      />
      {claims.items.length ? (
        <div className="card" style={{ padding: 0 }}>
          <table data-testid="claims">
            <thead>
              <tr>
                <th>Déclaré le</th>
                <th>Formule</th>
                <th>Assuré</th>
                <th>Sinistre du</th>
                <th style={{ textAlign: 'right' }}>Montant déclaré</th>
                <th>Étape</th>
              </tr>
            </thead>
            <tbody>
              {claims.items.map((claim) => {
                const [label, tone] = CLAIM_STATUS[claim.status]!;
                return (
                  <tr key={claim.id}>
                    <td>
                      <Link href={`/sinistres/${claim.id}`} data-testid="claim-link">
                        {formatDateTime(claim.createdAt)}
                      </Link>
                    </td>
                    <td>{claim.policy.plan.name}</td>
                    <td>
                      {claim.policy.insuredName}
                      <div className="small muted">{displayPhone(claim.policy.insuredPhone)}</div>
                    </td>
                    <td>{claim.occurredOn.split('-').reverse().join('/')}</td>
                    <td style={{ textAlign: 'right' }}>{formatXaf(claim.amount)}</td>
                    <td>
                      <Badge tone={tone}>{label}</Badge>
                      {claim.photos.length ? (
                        <span className="small muted"> · {claim.photos.length} photo(s)</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Aucun sinistre dans cette liste.</Empty>
      )}
    </>
  );
}
