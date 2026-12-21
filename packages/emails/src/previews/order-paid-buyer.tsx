import { OrderPaidBuyer } from '../order-paid-buyer.js';
import { sampleBuyer } from '../samples.js';

export default function Preview() {
  return <OrderPaidBuyer {...sampleBuyer} />;
}
