import { OrderExpired } from '../order-expired.js';
import { sampleExpired } from '../samples.js';

export default function Preview() {
  return <OrderExpired {...sampleExpired} />;
}
