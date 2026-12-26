# Lancer le site sur son ordinateur

Le site complet, avec sa propre base de données, sans dépendre du projet Supabase en ligne.

## Une seule fois

1. Installer [Node.js](https://nodejs.org/) 22 ou plus récent et [Docker Desktop](https://docs.docker.com/desktop/), puis démarrer Docker Desktop.
2. Dans le dossier du projet :

```bash
npm install
```

## À chaque fois

```bash
npm run local
```

La page Mosaïque s'ouvre dans le navigateur. Le premier démarrage télécharge environ 6 Go d'images Docker ; les suivants prennent moins d'une minute.

Pour arrêter le site, `Ctrl + C`. Pour arrêter aussi la base, en gardant ses données :

```bash
npm run local:stop
```

## Ce que contient la base locale

- Toutes les tables du projet, créées par `supabase/migrations`.
- Deux mosaïques d'exemple, sur M51 et la Tête de Cheval, produites par le moteur du projet à partir des images publiques Pan-STARRS (« Afficher la mosaïque Sky Map »).
- Aucun compte ni aucune image du site en ligne. Un compte créé ici n'existe que sur cet ordinateur.

`scripts/local/start.mjs` refuse d'écrire dans une base qui n'est pas locale.
