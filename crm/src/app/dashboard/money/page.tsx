import { redirect } from 'next/navigation';

export default function MoneyIndex() {
  redirect('/dashboard/money/quotes');
}
