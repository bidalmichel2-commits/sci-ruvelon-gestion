# Etats des lieux terrain

## Portee de cette branche

Cette evolution est optionnelle et reservee au compte administrateur authentifie. Elle ajoute un espace de preparation et de saisie d'etats des lieux sur le navigateur de Michel. Elle ne modifie pas les fonctions de gestion locative existantes. Les donnees de visite sont cloisonnees par l'identifiant Auth Supabase, et non par le nom affiche.

## Mise en place requise avant usage

1. Examiner puis appliquer `supabase/migrations/20261228_edl_terrain_offline.sql` sur un environnement de recette Supabase.
2. Publier les fichiers `web/` sur un hebergement HTTPS qui sert le service worker, puis valider le deploiement avant la production.
3. Ouvrir l'application connecte en administrateur sur l'appareil de Michel, puis Plus > Mode terrain > Activer.
4. Preparer chaque visite avec connexion et choisir le local, le preneur et le bail. Le brouillon conserve un instantane de ces informations pour la visite hors ligne.
5. Synchroniser les dossiers une fois une connexion retablie.

La migration est additive. Elle cree une table privee de dossiers et un bucket prive de photos ; elle ne supprime ni ne met a jour les tables metier existantes. La fonction de synchronisation cote serveur accepte seulement le compte administrateur qui est proprietaire du dossier. Les interventions sont ajoutees a `travaux` au moment de la synchronisation avec un identifiant stable pour permettre la reprise apres interruption.

## Donnees locales et signatures

Les brouillons et photos sont stockes dans IndexedDB du navigateur. Les photos ne sont pas chiffrees par l'application ; proteger l'appareil, le compte et le navigateur est necessaire. Ne pas partager une session ouverte. Un export ZIP local permet de garder une copie du dossier et des photos.

Le bouton « Apercu / PDF » ouvre une page d'impression du navigateur. L'utilisateur doit choisir « Enregistrer en PDF » ; le fichier n'est pas automatiquement ajoute au module Documents ni envoye par courriel. Une signature dessinee est une image associee au dossier et n'est pas une signature electronique qualifiee. Le document fige est empreinte SHA-256, mais cela ne certifie pas l'identite du signataire. Toute correction d'un EDL signe cree un nouveau dossier lie a l'original ; l'original signe n'est pas reecrit. La commande « Supprimer » masque le dossier et le rend restaurable sans effacer definitivement son contenu.

## Limites connues de la premiere version

- L'espace est reserve a Michel ; Matthieu et les locataires n'ont pas acces aux dossiers EDL dans cette premiere version.
- Les dossiers distants ne sont pas listes automatiquement sur un nouvel appareil. Les brouillons et photos locaux sont propres au navigateur ou ils ont ete crees.
- Les visites doivent etre preparees en ligne avant la saisie hors connexion ; les nouveaux locaux, preneurs et baux ne peuvent pas etre crees hors connexion.
- Le modele de pieces est basique et doit etre complete manuellement ; aucune comparaison automatique avec un precedent EDL n'est encore integree.
- Les photos ne sont pas annotables ; les options de flash et zoom ne sont pas gerees.
- Le PDF est produit via impression navigateur et n'est pas encore archive automatiquement dans Documents, rattache aux ecrans Locaux/Locataires/Baux, ni joint a un courriel.
- La politique de conflit evite l'ecrasement silencieux, mais le rapprochement manuel d'un dossier en conflit reste a definir.
- La conservation des photos supprimees apres synchronisation n'est pas proposee depuis l'interface.
- Une verification physique sur iPhone/Safari et Android/Chrome reste a faire ; les tests locaux ne remplacent pas cette validation.

## Controles effectues

Les tests Node verifies couvrent la generation d'empreinte, la structure d'archive ZIP et le caractere additif de la migration. Les controles de syntaxe JavaScript et `git diff --check` sont aussi executes. Les essais UI Playwright ne sont pas disponibles dans cet environnement car le module `playwright` n'est pas installe. Aucun test de production, de navigateur mobile, de migration distante, ni de deploiement n'a ete effectue.
