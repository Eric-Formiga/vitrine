import { OrderPaidSeller } from '../order-paid-seller.js';
import { sampleSeller } from '../samples.js';

export default function Preview() {
  return <OrderPaidSeller {...sampleSeller} />;
}
