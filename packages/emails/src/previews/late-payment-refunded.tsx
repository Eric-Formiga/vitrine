import { LatePaymentRefunded } from '../late-payment-refunded.js';
import { sampleRefunded } from '../samples.js';

export default function Preview() {
  return <LatePaymentRefunded {...sampleRefunded} />;
}
