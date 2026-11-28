import { Link } from 'react-router-dom';
import { Wallet, Award, Crown } from 'lucide-react';

/**
 * "Your ZivoPlus" in the signed-in guest's account menu (below Membership): Zivo Cash to spend,
 * Zivo Rewards tier and points (and what the next tier needs), and their membership with its main
 * benefit. Figures come from the header's guest summary; a row whose figures haven't loaded shows
 * its general line instead.
 */
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');

const yourZivoPlusRows = ({ balance, rewards: r, membership }) => {
  const plan = membership?.plan;
  const toNext = r?.next ? [r.next.nightsToGo > 0 && `${r.next.nightsToGo} night${r.next.nightsToGo === 1 ? '' : 's'}`, r.next.spendToGo > 0 && inr(r.next.spendToGo)].filter(Boolean).join(' or ') : '';
  const pct = plan?.benefits?.zivoDiscountPercent;
  const paid = plan && !plan.isFree;
  return [
    { key: 'cash', Icon: Wallet, tone: 'navy', to: '/wallet', label: 'Zivo Cash',
      value: balance !== undefined ? `${inr(balance)} to spend` : 'Your balance',
      line: Number(balance) > 0 ? 'Use it at checkout on any booking.' : 'Refunds land here instantly.' },
    { key: 'rewards', Icon: Award, tone: 'red', to: '/rewards', label: 'Zivo Rewards',
      value: r ? `${r.tier?.name || 'Member'} · ${num(r.available)} points` : 'Points on every stay',
      line: r?.next && toNext ? `${toNext} more to reach ${r.next.name}.` : r ? 'You are in the top tier.' : 'Earn points on every stay.' },
    { key: 'plan', Icon: Crown, tone: 'gold', to: '/membership', label: 'Membership',
      value: plan ? plan.name : 'Membership',
      line: paid
        ? `${pct ? `Extra ${pct}% off every stay` : 'Member benefits'}${membership?.expiresAt ? ` until ${new Date(membership.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}.`
        : `${pct ? `${pct}% member price. ` : ''}See plans for more savings.` },
  ];
};

const TONES = { red: 'bg-brand-50 text-brand-600', gold: 'bg-amber-50 text-amber-600', navy: 'bg-navy-50 text-navy-800' };

/** The block in the account menu (desktop dropdown and phone menu). */
const YourZivoPlus = ({ summary, LinkAs = Link, className = '' }) => (
  <div className={`whitespace-normal ${className}`}>
    <p className="px-4 pt-3 pb-1 text-xs font-bold uppercase tracking-wider text-gray-500">Your ZivoPlus</p>
    {yourZivoPlusRows(summary).map(({ key, Icon, tone, to, label, value, line }) => (
      <LinkAs key={key} to={to} className="flex items-start gap-3 px-4 py-2 hover:bg-gray-50">
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${TONES[tone]}`}><Icon size={16} aria-hidden="true" /></span>
        <span className="min-w-0">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500">{label}</span>
          <span className="block text-sm font-bold text-navy-900">{value}</span>
          <span className="block text-xs text-gray-600">{line}</span>
        </span>
      </LinkAs>
    ))}
  </div>
);

export default YourZivoPlus;
