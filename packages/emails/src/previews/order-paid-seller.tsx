import { OrderPaidSeller } from '../order-paid-seller';
import { sampleSeller } from '../samples';

export default function Preview() {
  return <OrderPaidSeller {...sampleSeller} />;
}
