import type { PrepMinutes } from '@zandu/api-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Clock3, CreditCard, ShieldCheck, Star, Store } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { displayPhone } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { operatorName, sellerKeys, useShop } from '../../src/seller/queries';
import { SettingRow, Toggle } from '../../src/seller/ui';
import { useSession } from '../../src/session';
import { colors, font, radius, space } from '../../src/theme';
import { Chip, ErrorText } from '../../src/ui/Form';
import { Card, Eyebrow } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';
import { Text } from '../../src/ui/Text';

const PREP: PrepMinutes[] = [15, 30, 60, 120];

function MyShop() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { signOut } = useSession();
  const shop = useShop();
  const update = useMutation({
    mutationFn: async (body: {
      isOpen?: boolean;
      defaultPrepMinutes?: PrepMinutes;
      shopType?:
        | 'shop'
        | 'restaurant'
        | 'artisan'
        | 'bus'
        | 'pharmacy'
        | 'pressing'
        | 'events'
        | 'hotel'
        | 'rental'
        | 'tutoring'
        | 'clinic'
        | 'farm'
        | 'carpool'
        | 'wholesale'
        | 'train';
    }) => unwrap(await api.PATCH('/v1/seller/shop', { body })),
    onSuccess: (updated) => {
      queryClient.setQueryData(sellerKeys.shop, updated);
      void queryClient.invalidateQueries({ queryKey: ['seller'] });
    },
  });

  if (shop.isPending) return <Loading />;
  if (shop.isError)
    return <Failure message={errorMessage(shop.error)} onRetry={() => void shop.refetch()} />;
  const s = shop.data;
  const isOpen =
    update.isPending && update.variables.isOpen !== undefined ? update.variables.isOpen : s.isOpen;
  const prep =
    update.isPending && update.variables.defaultPrepMinutes
      ? update.variables.defaultPrepMinutes
      : s.defaultPrepMinutes;
  const phone = displayPhone(s.payoutPhone);
  const shopType =
    update.isPending && update.variables.shopType ? update.variables.shopType : s.shopType;
  const restaurant = shopType === 'restaurant';

  return (
    <Screen>
      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{isOpen ? t.vendor.shopOpen : t.vendor.shopClosed}</Text>
            <Text style={styles.muted}>{t.vendor.shopOpenHint}</Text>
          </View>
          <Toggle
            value={isOpen}
            onChange={(next) => update.mutate({ isOpen: next })}
            label={t.vendor.shopOpen}
            disabled={update.isPending}
            testID="shop-open-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.food.restaurant}</Text>
            <Text style={styles.muted}>{t.food.restaurantHint}</Text>
          </View>
          <Toggle
            value={restaurant}
            onChange={(next) => update.mutate({ shopType: next ? 'restaurant' : 'shop' })}
            label={t.food.restaurant}
            disabled={update.isPending}
            testID="shop-restaurant-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.booking.artisanShop}</Text>
            <Text style={styles.muted}>{t.booking.artisanShopHint}</Text>
          </View>
          <Toggle
            value={shopType === 'artisan'}
            onChange={(next) => update.mutate({ shopType: next ? 'artisan' : 'shop' })}
            label={t.booking.artisanShop}
            disabled={update.isPending}
            testID="shop-artisan-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.bus.companyShop}</Text>
            <Text style={styles.muted}>{t.bus.companyShopHint}</Text>
          </View>
          <Toggle
            value={shopType === 'bus'}
            onChange={(next) => update.mutate({ shopType: next ? 'bus' : 'shop' })}
            label={t.bus.companyShop}
            disabled={update.isPending}
            testID="shop-bus-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.pharmacy.shopToggle}</Text>
            <Text style={styles.muted}>{t.pharmacy.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'pharmacy'}
            onChange={(next) => update.mutate({ shopType: next ? 'pharmacy' : 'shop' })}
            label={t.pharmacy.shopToggle}
            disabled={update.isPending}
            testID="shop-pharmacy-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.laundry.shopToggle}</Text>
            <Text style={styles.muted}>{t.laundry.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'pressing'}
            onChange={(next) => update.mutate({ shopType: next ? 'pressing' : 'shop' })}
            label={t.laundry.shopToggle}
            disabled={update.isPending}
            testID="shop-pressing-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.events.shopToggle}</Text>
            <Text style={styles.muted}>{t.events.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'events'}
            onChange={(next) => update.mutate({ shopType: next ? 'events' : 'shop' })}
            label={t.events.shopToggle}
            disabled={update.isPending}
            testID="shop-events-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.stays.shopToggle}</Text>
            <Text style={styles.muted}>{t.stays.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'hotel'}
            onChange={(next) => update.mutate({ shopType: next ? 'hotel' : 'shop' })}
            label={t.stays.shopToggle}
            disabled={update.isPending}
            testID="shop-hotel-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.rentals.shopToggle}</Text>
            <Text style={styles.muted}>{t.rentals.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'rental'}
            onChange={(next) => update.mutate({ shopType: next ? 'rental' : 'shop' })}
            label={t.rentals.shopToggle}
            disabled={update.isPending}
            testID="shop-rental-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.lessons.shopToggle}</Text>
            <Text style={styles.muted}>{t.lessons.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'tutoring'}
            onChange={(next) => update.mutate({ shopType: next ? 'tutoring' : 'shop' })}
            label={t.lessons.shopToggle}
            disabled={update.isPending}
            testID="shop-tutoring-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.health.shopToggle}</Text>
            <Text style={styles.muted}>{t.health.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'clinic'}
            onChange={(next) => update.mutate({ shopType: next ? 'clinic' : 'shop' })}
            label={t.health.shopToggle}
            disabled={update.isPending}
            testID="shop-clinic-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.wholesale.shopToggle}</Text>
            <Text style={styles.muted}>{t.wholesale.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'wholesale'}
            onChange={(next) => update.mutate({ shopType: next ? 'wholesale' : 'shop' })}
            label={t.wholesale.shopToggle}
            disabled={update.isPending}
            testID="shop-wholesale-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.farm.shopToggle}</Text>
            <Text style={styles.muted}>{t.farm.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'farm'}
            onChange={(next) => update.mutate({ shopType: next ? 'farm' : 'shop' })}
            label={t.farm.shopToggle}
            disabled={update.isPending}
            testID="shop-farm-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.train.shopToggle}</Text>
            <Text style={styles.muted}>{t.train.shopToggleHint}</Text>
          </View>
          <Toggle
            value={shopType === 'train'}
            onChange={(next) => update.mutate({ shopType: next ? 'train' : 'shop' })}
            label={t.train.shopToggle}
            disabled={update.isPending}
            testID="shop-train-toggle"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.carpool.driverShop}</Text>
            <Text style={styles.muted}>{t.carpool.driverShopHint}</Text>
          </View>
          <Toggle
            value={shopType === 'carpool'}
            onChange={(next) => update.mutate({ shopType: next ? 'carpool' : 'shop' })}
            label={t.carpool.driverShop}
            disabled={update.isPending}
            testID="shop-carpool-toggle"
          />
        </View>
      </Card>

      <Card>
        <Eyebrow>{t.vendor.defaultPrep}</Eyebrow>
        <View style={styles.wrap}>
          {PREP.map((minutes) => (
            <Chip
              key={minutes}
              label={t.vendor.prepChoices[minutes]!}
              selected={prep === minutes}
              onPress={() => update.mutate({ defaultPrepMinutes: minutes })}
              testID={`shop-prep-${minutes}`}
            />
          ))}
        </View>
      </Card>
      <ErrorText message={update.error ? errorMessage(update.error) : null} />

      <View style={styles.list}>
        <SettingRow
          icon={Store}
          title={t.vendor.infoAndLogo}
          value={`${s.shopName} · ${s.pickupZoneName}`}
          onPress={() => router.push({ pathname: '/vendeur/ouvrir', params: { edit: '1' } })}
        />
        <SettingRow
          icon={Clock3}
          title={t.vendor.hours}
          value={s.openingHours ?? t.vendor.hoursMissing}
          onPress={() => router.push('/vendeur/horaires')}
          testID="shop-hours"
        />
        <SettingRow
          icon={CreditCard}
          title={t.vendor.mobileMoneyAccount}
          value={`${operatorName(s.payoutOperator)} · ${phone.slice(0, 2)} ••• •• ${phone.slice(-2)}`}
          onPress={() => router.push('/vendeur/compte')}
        />
        <SettingRow
          icon={ShieldCheck}
          title={t.seller.actions.verification}
          value={
            s.verificationStatus === 'verified'
              ? t.seller.verified
              : t.seller.productStatus.pending_review
          }
          onPress={() => router.push('/vendeur/verification')}
        />
        <SettingRow
          icon={Star}
          title={t.vendor.reviewsTitle}
          value={
            s.ratingCount
              ? `${(s.ratingAvg ?? 0).toFixed(1).replace('.', ',')} · ${t.vendor.reviewsCount(s.ratingCount)}`
              : t.vendor.noReviews
          }
          onPress={() => router.push('/vendeur/avis')}
          testID="shop-reviews"
        />
      </View>

      <Pressable
        onPress={() => void signOut().then(() => router.replace('/'))}
        accessibilityRole="button"
        style={styles.logout}
      >
        <Text style={styles.logoutText}>{t.vendor.logout}</Text>
      </Pressable>
    </Screen>
  );
}

/** Ma boutique (maquette) : congés, préparation par défaut, infos, horaires, compte, avis. */
export default function MyShopScreen() {
  return (
    <RequireRole role="seller">
      <MyShop />
    </RequireRole>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  flex: { flex: 1, gap: 4 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small, lineHeight: 18 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  list: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  logout: { alignItems: 'center', padding: space.md },
  logoutText: { color: colors.danger, fontWeight: '700', fontSize: font.body },
});
