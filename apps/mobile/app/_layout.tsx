import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular';
import { DMSans_500Medium } from '@expo-google-fonts/dm-sans/500Medium';
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold';
import { Unbounded_700Bold } from '@expo-google-fonts/unbounded/700Bold';
import { Unbounded_800ExtraBold } from '@expo-google-fonts/unbounded/800ExtraBold';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { queryClient } from '../src/api';
import { CartProvider } from '../src/cart';
import { t } from '../src/i18n/fr';
import { SessionProvider } from '../src/session';
import { colors } from '../src/theme';
import { darkHeader } from '../src/ui/navigation';
import { OfflineBar } from '../src/ui/OfflineBar';
import { OutboxRunner } from '../src/seller/outbox';
import { PushNotifications } from '../src/notifications';
import { loadDemo } from '../src/demo';
import { loadServer, needsServer } from '../src/server';
import { IncomingCalls } from '../src/call/IncomingCalls';
import { setupCalls } from '../src/call/session';

// WebRTC natif (appels dans l'application) prêt avant le premier écran.
setupCalls();

// Un lien direct (notification, partage) garde l'accueil en dessous : le bouton retour y ramène.
export const unstable_settings = { initialRouteName: '(tabs)' };

export default function RootLayout() {
  // Polices comprises dans l'application (aucun téléchargement) ; l'écran attend leur chargement.
  const [fontsLoaded, fontError] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_700Bold,
    Unbounded_700Bold,
    Unbounded_800ExtraBold,
  });
  // APK de test : le serveur choisi est relu avant le premier appel à l'API ; démonstration :
  // les données fictives enregistrées sur le téléphone.
  const [serverLoaded, setServerLoaded] = useState(false);
  useEffect(() => {
    void Promise.all([loadServer(), loadDemo()]).finally(() => setServerLoaded(true));
  }, []);
  if ((!fontsLoaded && !fontError) || !serverLoaded) return null;
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <CartProvider>
            <StatusBar style="light" />
            <ServerGate />
            <OutboxRunner />
            <PushNotifications />
            <IncomingCalls />
            <OfflineBar>
              <Stack
                screenOptions={{
                  ...darkHeader,
                  headerBackTitle: t.common.back,
                  contentStyle: { backgroundColor: colors.background },
                }}
              >
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen name="produit/[id]" options={{ title: '' }} />
                <Stack.Screen name="notifications" options={{ title: t.inbox.title }} />
                <Stack.Screen name="serveur" options={{ title: t.server.title }} />
                <Stack.Screen name="supprimer-compte" options={{ title: t.deletion.title }} />
                <Stack.Screen name="messages/[orderId]" options={{ title: t.messages.open }} />
                <Stack.Screen
                  name="appel/[callId]"
                  options={{ headerShown: false, presentation: 'fullScreenModal' }}
                />
                <Stack.Screen
                  name="connexion"
                  options={{ title: t.auth.title, presentation: 'modal' }}
                />
                <Stack.Screen name="commande/livraison" options={{ title: t.checkout.title }} />
                <Stack.Screen name="paiement/[checkoutId]" options={{ title: t.payment.title }} />
                <Stack.Screen name="commande/[id]" options={{ title: t.orders.order }} />
                <Stack.Screen name="envoi/nouveau" options={{ title: t.parcel.title }} />
                <Stack.Screen name="repas/index" options={{ title: t.food.title }} />
                <Stack.Screen name="fidelite" options={{ title: t.loyalty.title }} />
                <Stack.Screen name="moto" options={{ title: t.ride.title }} />
                <Stack.Screen name="marche" options={{ title: t.errand.title }} />
                <Stack.Screen name="recharges" options={{ title: t.services2.title }} />
                <Stack.Screen name="artisans/index" options={{ title: t.booking.title }} />
                <Stack.Screen name="artisans/[id]" options={{ title: t.booking.title }} />
                <Stack.Screen name="devis" options={{ title: t.booking.myRequests }} />
                <Stack.Screen name="location/index" options={{ title: t.rentals.title }} />
                <Stack.Screen name="location/[id]" options={{ title: t.rentals.title }} />
                <Stack.Screen name="vendeur/location" options={{ title: t.rentals.link }} />
                <Stack.Screen name="covoiturage/index" options={{ title: t.carpool.title }} />
                <Stack.Screen name="train/index" options={{ title: t.train.title }} />
                <Stack.Screen name="assurances/index" options={{ title: t.insurance.title }} />
                <Stack.Screen name="assurances/[planId]" options={{ title: t.insurance.title }} />
                <Stack.Screen
                  name="assurances/contrat/[id]"
                  options={{ title: t.insurance.certificate }}
                />
                <Stack.Screen name="grossistes/index" options={{ title: t.wholesale.title }} />
                <Stack.Screen name="grossistes/[id]" options={{ title: t.wholesale.title }} />
                <Stack.Screen name="ordonnances/index" options={{ title: t.prescription.mine }} />
                <Stack.Screen name="ordonnances/nouvelle" options={{ title: t.prescription.new }} />
                <Stack.Screen name="vendeur/ordonnances" options={{ title: t.prescription.link }} />
                <Stack.Screen name="demarches/index" options={{ title: t.procedures.title }} />
                <Stack.Screen name="demarches/[id]" options={{ title: t.procedures.title }} />
                <Stack.Screen
                  name="demarches/dossier/[id]"
                  options={{ title: t.procedures.mine }}
                />
                <Stack.Screen name="producteurs/index" options={{ title: t.farm.title }} />
                <Stack.Screen name="producteurs/[id]" options={{ title: t.farm.title }} />
                <Stack.Screen name="vendeur/ferme" options={{ title: t.farm.link }} />
                <Stack.Screen name="sante/index" options={{ title: t.health.title }} />
                <Stack.Screen name="sante/[id]" options={{ title: t.health.title }} />
                <Stack.Screen name="sante/rendez-vous" options={{ title: t.health.mine }} />
                <Stack.Screen name="vendeur/agenda" options={{ title: t.health.link }} />
                <Stack.Screen name="cours/index" options={{ title: t.lessons.title }} />
                <Stack.Screen name="cours/[id]" options={{ title: t.lessons.title }} />
                <Stack.Screen name="vendeur/cours" options={{ title: t.lessons.link }} />
                <Stack.Screen name="cagnotte/index" options={{ title: t.pots.title }} />
                <Stack.Screen name="cagnotte/nouvelle" options={{ title: t.pots.newPot }} />
                <Stack.Screen name="cagnotte/[code]" options={{ title: t.pots.title }} />
                <Stack.Screen name="tontine/nouvelle" options={{ title: t.pots.newTontine }} />
                <Stack.Screen name="tontine/[id]" options={{ title: t.pots.title }} />
                <Stack.Screen name="hotels/index" options={{ title: t.stays.title }} />
                <Stack.Screen name="hotels/[id]" options={{ title: t.stays.title }} />
                <Stack.Screen name="vendeur/hotel" options={{ title: t.stays.link }} />
                <Stack.Screen name="evenements/index" options={{ title: t.events.title }} />
                <Stack.Screen name="evenements/[id]" options={{ title: t.events.title }} />
                <Stack.Screen name="vendeur/evenements/index" options={{ title: t.events.mine }} />
                <Stack.Screen
                  name="vendeur/evenements/[id]"
                  options={{ title: t.events.control }}
                />
                <Stack.Screen name="pressing/index" options={{ title: t.laundry.title }} />
                <Stack.Screen name="pressing/[id]" options={{ title: t.laundry.title }} />
                <Stack.Screen name="gaz/index" options={{ title: t.refill.title }} />
                <Stack.Screen name="gaz/abonnement" options={{ title: t.refill.newTitle }} />
                <Stack.Screen name="pharmacies/index" options={{ title: t.pharmacy.title }} />
                <Stack.Screen name="pharmacies/[id]" options={{ title: t.pharmacy.title }} />
                <Stack.Screen name="vendeur/gardes" options={{ title: t.pharmacy.link }} />
                <Stack.Screen name="bus/index" options={{ title: t.bus.title }} />
                <Stack.Screen name="bus/[id]" options={{ title: t.bus.title }} />
                <Stack.Screen name="vendeur/bus/index" options={{ title: t.bus.myTrips }} />
                <Stack.Screen name="vendeur/bus/[id]" options={{ title: t.bus.passengers }} />
                <Stack.Screen name="annonces/index" options={{ title: t.listings.title }} />
                <Stack.Screen name="annonces/nouvelle" options={{ title: t.listings.newTitle }} />
                <Stack.Screen name="annonces/mes-annonces" options={{ title: t.listings.mine }} />
                <Stack.Screen name="annonces/[id]/index" options={{ title: t.listings.title }} />
                <Stack.Screen
                  name="annonces/[id]/messages"
                  options={{ title: t.listings.conversations }}
                />
                <Stack.Screen name="repas/[sellerId]" options={{ title: t.food.menu }} />
                <Stack.Screen name="litige/[orderId]" options={{ title: t.dispute.title }} />
                <Stack.Screen name="vendeur/ouvrir" options={{ title: t.seller.openTitle }} />
                <Stack.Screen name="vendeur/(onglets)" options={{ headerShown: false }} />
                <Stack.Screen name="vendeur/compte" options={{ title: t.seller.openTitle }} />
                <Stack.Screen name="vendeur/boutique" options={{ title: t.vendor.myShop }} />
                <Stack.Screen name="vendeur/avis" options={{ title: t.vendor.reviewsTitle }} />
                <Stack.Screen name="vendeur/statistiques" options={{ title: t.stats.title }} />
                <Stack.Screen name="vendeur/promotions" options={{ title: t.promo.couponsTitle }} />
                <Stack.Screen name="vendeur/devis" options={{ title: t.booking.inbox }} />
                <Stack.Screen name="vendeur/horaires" options={{ title: t.vendor.hours }} />
                <Stack.Screen name="vendeur/retrait" options={{ title: t.vendor.withdrawTitle }} />
                <Stack.Screen name="vendeur/commande/[id]" options={{ title: t.orders.order }} />
                <Stack.Screen
                  name="vendeur/produit/nouveau"
                  options={{ title: t.seller.newProduct }}
                />
                <Stack.Screen
                  name="vendeur/produit/[id]"
                  options={{ title: t.seller.editProduct }}
                />
                <Stack.Screen
                  name="vendeur/verification"
                  options={{ title: t.seller.verificationTitle }}
                />
                <Stack.Screen name="livreur/(onglets)" options={{ headerShown: false }} />
                <Stack.Screen name="livreur/[orderId]" options={{ title: t.rider.title }} />
                <Stack.Screen
                  name="livreur/incident/[orderId]"
                  options={{ title: t.rider.incidentTitle }}
                />
              </Stack>
            </OfflineBar>
          </CartProvider>
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

/** APK de test sans serveur choisi : l'écran « Serveur de test » s'ouvre d'abord. */
function ServerGate() {
  const router = useRouter();
  useEffect(() => {
    if (needsServer()) router.push('/serveur');
  }, [router]);
  return null;
}
