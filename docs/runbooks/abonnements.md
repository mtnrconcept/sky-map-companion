# Abonnements et crédits d'IA

## Formules

| Formule     | Par mois | Par an   | Crédits d'IA par mois  |
| ----------- | -------- | -------- | ---------------------- |
| Gratuit     | 0 €      | 0 €      | aucun, l'IA est fermée |
| Observateur | 4,99 €   | 49,90 €  | 100                    |
| Passionné   | 9,99 €   | 99,90 €  | 200                    |
| Expert      | 19,99 €  | 199,90 € | 400                    |

Une question à Vega ou l'analyse d'une photo coûte 1 crédit, une comparaison 2. Les prix sont dans `src/features/billing/domain/plans.ts`. Le test `ai-costs.test.ts` refuse un prix qui ferait perdre de l'argent si tous les crédits étaient utilisés au coût maximal, frais de Stripe et TVA compris.

## Ouvrir le paiement

Le paiement reste fermé tant qu'une ligne manque. La page `/administration` dit laquelle.

1. Appliquer la migration `20261228020000_subscriptions_credits_community.sql` à la base en ligne.
2. Chez Stripe, activer le compte, puis créer un point de réception (webhook) vers `https://<site>/api/billing/webhook` avec ces événements : `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Les produits, les prix et la page de gestion se créent seuls au premier achat.
3. Dans Vercel, remplir les variables, puis redéployer (celles en `VITE_` sont lues pendant la construction) :

| Variable                      | Contenu                                                    |
| ----------------------------- | ---------------------------------------------------------- |
| `STRIPE_SECRET_KEY`           | clé secrète de Stripe                                      |
| `STRIPE_WEBHOOK_SECRET`       | secret du point de réception                               |
| `LOVABLE_API_KEY`             | clé du service d'IA de Lovable                             |
| `SUPABASE_URL`                | adresse de la base                                         |
| `SUPABASE_SERVICE_ROLE_KEY`   | clé serveur de la base                                     |
| `VITE_SITE_COMMERCIAL`        | `1` : ouvre la vente et retire les images non commerciales |
| `VITE_PUBLISHER_NAME`         | nom ou société, si différent de Raphaël Barman             |
| `VITE_PUBLISHER_ADDRESS`      | adresse postale                                            |
| `VITE_PUBLISHER_COUNTRY`      | pays                                                       |
| `VITE_PUBLISHER_EMAIL`        | adresse de contact, publiée sur le site                    |
| `VITE_PUBLISHER_REGISTRATION` | numéro d'immatriculation, obligatoire en France            |
| `VITE_PUBLISHER_MEDIATOR`     | médiateur de la consommation, obligatoire en France        |
| `STRIPE_AUTOMATIC_TAX`        | facultatif, `1` : Stripe calcule la TVA                    |
| `SITE_URL`                    | facultatif, adresse publique si elle change                |

4. Essayer un achat avec les clés de test de Stripe, une question à Vega, une rétractation, puis passer aux vraies clés.
5. Si l'adresse du site change, la corriger aussi dans `public/robots.txt` et `public/sitemap.xml`.

Dans Supabase, la page `https://<site>/auth` doit faire partie des adresses de retour autorisées : elle sert au mot de passe oublié et à la confirmation de l'e-mail.

## Rétractation et résiliation

- « Se rétracter du contrat ici » est affiché pendant 14 jours sur `/compte`. L'abonnement s'arrête, Stripe rembourse le prix moins la part des crédits utilisés, et la personne télécharge un accusé de réception.
- La résiliation passe par la page de gestion de Stripe. La formule reste ouverte jusqu'à la fin de la période payée.
- Le site n'envoie aucun e-mail. Activer dans Stripe les e-mails de paiement et de remboursement.

## Gestes d'administration

À faire dans l'éditeur SQL de Supabase.

```sql
-- Donner l'accès à /administration
insert into public.site_admins (user_id)
select id from auth.users where email = 'adresse@exemple.org';
```

```sql
-- Offrir une formule sans paiement, jusqu'à une date
insert into public.subscriptions
  (user_id, plan, billing_interval, status, monthly_credits, source, current_period_end)
select id, 'expert', 'month', 'active', 400, 'manual', '2027-12-31'
from auth.users where email = 'adresse@exemple.org';
```

## Vérifier

- `npx vitest run src/features/billing src/features/assistant`
- `psql "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/database/subscriptions_community.test.sql`, sur une base locale seulement
