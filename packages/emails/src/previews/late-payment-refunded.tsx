import { LatePaymentRefunded } from '../late-payment-refunded';
import { sampleRefunded } from '../samples';

export default function Preview() {
  return <LatePaymentRefunded {...sampleRefunded} />;
}
