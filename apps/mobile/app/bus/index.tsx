import { TripSearch } from '../../src/bus/TripSearch';

/** Billets de bus : choisir le trajet et le jour, puis un départ. */
export default function BusScreen() {
  return <TripSearch mode="bus" />;
}
