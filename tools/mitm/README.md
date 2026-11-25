# Relevé des catalogues par proxy (mitmproxy)

Pour les catalogues dont la page est vide au départ (application mobile, site dynamique), les cotes
arrivent en JSON depuis les API internes du site. L'addon `catalog_addon.py` lit ces réponses **sur
votre propre trafic** et envoie les cotes reconnues à Analyse Photo.

## Mise en route

```bash
pip install mitmproxy
# Jeton de contribution (12 h)
curl -s -X POST https://analyse-photo.onrender.com/api/catalogs/token
AP_API=https://analyse-photo.onrender.com AP_TOKEN=<jeton> AP_REF=LW4 \
  mitmdump -s tools/mitm/catalog_addon.py
```

1. Réglez le proxy de l'appareil (ou du navigateur) sur `IP_du_PC:8080`.
2. Ouvrez http://mitm.it depuis l'appareil et installez le certificat mitmproxy (appareil personnel uniquement).
3. Consultez la fiche de l'ébauche `AP_REF` dans le catalogue : les cotes s'affichent dans le terminal
   et sont enregistrées (elles servent ensuite à « Identifier la clé »).

Alternatives sans proxy : onglet **Réseau** des outils de développement du navigateur (filtre « Fetch/XHR »,
copier la réponse JSON), Charles Proxy, ou l'extension Analyse Photo (qui fait la même lecture dans l'onglet).

## Cadre

- Votre appareil, votre trafic, des données que le catalogue vous affiche déjà : rien n'est contourné,
  aucune connexion n'est forcée, aucune requête n'est rejouée.
- Les conditions d'utilisation de certains catalogues limitent la réutilisation de leurs données :
  vérifiez-les avant un usage commercial ; les cotes relevées restent sur votre serveur.
- Retirez le certificat mitmproxy de l'appareil une fois le relevé terminé.
