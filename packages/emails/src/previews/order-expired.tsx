import { OrderExpired } from '../order-expired';
import { sampleExpired } from '../samples';

export default function Preview() {
  return <OrderExpired {...sampleExpired} />;
}
