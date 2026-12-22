# Spécification de sécurité Firestore

## Invariants de données
1. Toute donnée appartient exclusivement au chemin `/users/{userId}/...` où `userId == request.auth.uid`.
2. Toutes les opérations d'écriture exigent un utilisateur authentifié avec `request.auth.token.email_verified == true`.
3. Les champs `ownerId`, `companyId` (pour les snapshots) et `createdAt` sont immuables après création.
4. Les horodatages `createdAt` (création) et `updatedAt` (création et mise à jour) doivent correspondre exactement à `request.time`.
5. Aucun champ caché (*shadow field*) n'est accepté sur création (`hasOnly`) ni sur mise à jour (`affectedKeys().hasOnly(...)`).
6. Tous les identifiants de document respectent `^[a-zA-Z0-9_\-]+$` et une longueur maximale de 128 caractères (non appliqué aux opérations `list`).
7. Les tableaux intégrés sont strictement bornés : `valParams <= 10`, `killSwitches <= 30`, `kpis <= 20`, `criteria <= 20`, `watchlists.items <= 100`.
8. Un snapshot trimestriel ne peut être créé que si le dossier parent `companies/{companyId}` existe et appartient à l'utilisateur.

## 12 payloads hostiles (Dirty Dozen)
1. **Cross-user read** : utilisateur B tentant de lire `/users/userA/companies/googl` → `PERMISSION_DENIED`.
2. **Cross-user list** : utilisateur B tentant de lister `/users/userA/watchlists` → `PERMISSION_DENIED`.
3. **Owner spoofing** : utilisateur A créant une position avec `ownerId: "userB"` → `PERMISSION_DENIED`.
4. **Unverified email write** : compte avec `email_verified: false` écrivant dans `companies` → `PERMISSION_DENIED`.
5. **Shadow field on create** : ajout d'un champ non déclaré `isAdmin: true` dans `companies` → `PERMISSION_DENIED`.
6. **Shadow field on update** : mise à jour incluant `injectedFlag: true` → `PERMISSION_DENIED`.
7. **Immutable field mutation** : modification de `ownerId` ou `createdAt` lors d'un `update` → `PERMISSION_DENIED`.
8. **Fake timestamp** : création ou mise à jour avec un `updatedAt` client différent de `request.time` → `PERMISSION_DENIED`.
9. **ID poisoning** : création d'un document avec un ID contenant des caractères invalides (`bad/id` ou > 128 caractères) → `PERMISSION_DENIED`.
10. **Oversized array** : watchlist contenant 101 éléments (> max 100) ou `killSwitches` contenant 31 éléments → `PERMISSION_DENIED`.
11. **Value poisoning** : mise à jour de `targetSizing` avec `99` (hors `[2, 5, 10]`) ou `currentPrice: -50` → `PERMISSION_DENIED`.
12. **Orphan snapshot** : création d'un snapshot sous un `companyId` inexistant → `PERMISSION_DENIED`.
