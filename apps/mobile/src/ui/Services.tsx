import { useRouter, type Href } from 'expo-router';
import {
  BedDouble,
  Bike,
  Car,
  Gift,
  GraduationCap,
  Stethoscope,
  Sprout,
  Landmark,
  ShieldCheck,
  HandCoins,
  Megaphone,
  Bus,
  Cross,
  Flame,
  Shirt,
  Package,
  Warehouse,
  TrainFront,
  Pill,
  ShoppingBasket,
  Smartphone,
  Ticket,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n/fr';
import { colors, font, radius, space } from '../theme';
import { Text } from './Text';

interface Service {
  key: string;
  label: string;
  icon: LucideIcon;
  href: Href;
}

/** Services de la super-application, sous la recherche de l'accueil. */
const SERVICES: Service[] = [
  { key: 'ride', label: t.services.ride, icon: Bike, href: '/moto' },
  { key: 'food', label: t.services.food, icon: UtensilsCrossed, href: '/repas' },
  { key: 'errand', label: t.services.errand, icon: ShoppingBasket, href: '/marche' },
  { key: 'parcel', label: t.services.parcel, icon: Package, href: '/envoi/nouveau' },
  { key: 'artisans', label: t.services.artisans, icon: Wrench, href: '/artisans' },
  { key: 'pressing', label: t.services.pressing, icon: Shirt, href: '/pressing' },
  { key: 'gaz', label: t.services.refill, icon: Flame, href: '/gaz' },
  { key: 'pharmacies', label: t.services.pharmacies, icon: Cross, href: '/pharmacies' },
  { key: 'ordonnances', label: t.services.prescriptions, icon: Pill, href: '/ordonnances' },
  { key: 'bus', label: t.services.bus, icon: Bus, href: '/bus' },
  { key: 'train', label: t.services.train, icon: TrainFront, href: '/train' },
  { key: 'evenements', label: t.services.events, icon: Ticket, href: '/evenements' },
  { key: 'hotels', label: t.services.hotels, icon: BedDouble, href: '/hotels' },
  { key: 'location', label: t.services.rentals, icon: Car, href: '/location' },
  { key: 'cagnotte', label: t.services.pots, icon: HandCoins, href: '/cagnotte' },
  { key: 'cours', label: t.services.lessons, icon: GraduationCap, href: '/cours' },
  { key: 'sante', label: t.services.health, icon: Stethoscope, href: '/sante' },
  { key: 'producteurs', label: t.services.farms, icon: Sprout, href: '/producteurs' },
  { key: 'covoiturage', label: t.services.carpool, icon: Car, href: '/covoiturage' },
  { key: 'demarches', label: t.services.procedures, icon: Landmark, href: '/demarches' },
  { key: 'assurances', label: t.services.insurance, icon: ShieldCheck, href: '/assurances' },
  { key: 'grossistes', label: t.services.wholesale, icon: Warehouse, href: '/grossistes' },
  { key: 'listings', label: t.services.listings, icon: Megaphone, href: '/annonces' },
  { key: 'topup', label: t.services.topup, icon: Smartphone, href: '/recharges' },
  { key: 'loyalty', label: t.services.loyalty, icon: Gift, href: '/fidelite' },
];

export function ServicesRow() {
  const router = useRouter();
  return (
    <View style={styles.row} accessibilityRole="menu">
      {SERVICES.map(({ key, label, icon: Icon, href }) => (
        <Pressable
          key={key}
          onPress={() => router.push(href)}
          style={styles.tile}
          accessibilityRole="button"
          accessibilityLabel={label}
          testID={`service-${key}`}
        >
          <View style={styles.icon}>
            <Icon color={colors.onBrand} size={20} strokeWidth={2} />
          </View>
          {/* Deux lignes : « Courses au marché » reste lisible sur un petit téléphone. */}
          <Text style={styles.label} numberOfLines={2}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 56,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  icon: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    flex: 1,
    color: colors.text,
    fontWeight: '700',
    fontSize: font.small,
    lineHeight: font.small * 1.25,
  },
});
