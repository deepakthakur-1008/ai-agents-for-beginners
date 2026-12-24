import { Banknote, Check, CircleDashed, Package, PackageCheck, Truck, Undo2, X, type LucideIcon } from 'lucide-react';
import type { Order, OrderStatus } from '../lib/types';
import { Pill } from '../ui/kit';

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  new: { label: 'Waiting for payment', tone: 'warn', icon: CircleDashed },
  confirmed: { label: 'To pack', tone: 'info', icon: Package },
  packed: { label: 'To send', tone: 'info', icon: PackageCheck },
  shipped: { label: 'On its way', tone: 'neutral', icon: Truck },
  delivered: { label: 'Delivered', tone: 'good', icon: Check },
  cancelled: { label: 'Cancelled', tone: 'bad', icon: X },
};
const PAYMENT: Record<Order['paymentStatus'], { label: string; tone: Tone; icon: LucideIcon }> = {
  pending: { label: 'Not paid', tone: 'warn', icon: CircleDashed },
  paid: { label: 'Paid', tone: 'good', icon: Banknote },
  cod: { label: 'Pays on delivery', tone: 'neutral', icon: Banknote },
  refunded: { label: 'Refunded', tone: 'neutral', icon: Undo2 },
};

export function StatusPill({ order }: { order: Pick<Order, 'status'> }) {
  const { label, tone, icon } = ORDER_STATUS[order.status];
  return <Pill tone={tone} icon={icon}>{label}</Pill>;
}
export function PaymentPill({ order }: { order: Pick<Order, 'paymentStatus'> }) {
  const { label, tone, icon } = PAYMENT[order.paymentStatus];
  return <Pill tone={tone} icon={icon}>{label}</Pill>;
}
