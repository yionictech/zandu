import { TripSearch } from '../../src/bus/TripSearch';

/** Covoiturage entre villes : les places libres des voitures de conducteurs vérifiés. */
export default function CarpoolScreen() {
  return <TripSearch mode="carpool" />;
}
