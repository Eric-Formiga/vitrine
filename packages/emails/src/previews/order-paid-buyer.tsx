import { OrderPaidBuyer } from '../order-paid-buyer';
import { sampleBuyer } from '../samples';

export default function Preview() {
  return <OrderPaidBuyer {...sampleBuyer} />;
}
