import type {
  AssetFamily,
  CompanyDocument,
  DocumentSummaryPresetKey,
  KillSwitch,
  LibraryPromptKey,
} from '../types/app';
import { FAMILY_FORBIDDEN } from './constants';

export interface PromptCompanyContext {
  name: string;
  ticker: string;
  family: AssetFamily;
  sector?: string;
  price?: number;
  currency?: string;
  bearType?: string;
  killSwitches?: KillSwitch[];
  documents?: CompanyDocument[];
  thesisMd?: string;
  reportMd?: string;
}

export interface DocumentSummaryPreset {
  key: DocumentSummaryPresetKey;
  label: string;
  shortDesc: string;
  instruction: string;
}

export const DOCUMENT_SUMMARY_PRESETS: DocumentSummaryPreset[] = [
  {
    key: 'executive',
    label: 'Synthèse exécutive',
    shortDesc: 'Chiffres clés, segments, guidance et faits marquants.',
    instruction:
      "Produis une synthèse exécutive auditable en markdown : (1) chiffres clés publiés (CA, marges, résultat net, FCF, dette nette / trésorerie) avec période et statut [VÉRIFIÉ] ; (2) dynamique par segment et zone géographique ; (3) faits marquants opérationnels et stratégiques ; (4) guidance ou perspectives ; (5) 3 points de vigilance majeurs. Zéro chiffre inventé.",
  },
  {
    key: 'risks_footnotes',
    label: 'Risques & footnotes cachées',
    shortDesc: 'Litiges, hors-bilan, concentration, fiscalité et auditeur.',
    instruction:
      "Extrait de façon chirurgicale les risques substantiels et les notes annexes (footnotes) critiques : (1) concentration clients/fournisseurs/géo ; (2) engagements hors-bilan, baux, garanties, dérivés ; (3) litiges, enquêtes réglementaires, risques fiscaux ; (4) parties liées, changements d'auditeur ou de méthodes comptables ; (5) nouveaux facteurs de risque par rapport à l'historique. Cite la section/note quand présente.",
  },
  {
    key: 'forensic_accounting',
    label: 'Qualité comptable (SBC, BFR, Capex)',
    shortDesc: 'Bridge RN → FCF, non-GAAP, créances clients et dilution.',
    instruction:
      "Réalise un audit comptable (forensic check) à partir du document : (1) reconnaissance du CA, créances clients / DSO, stocks et retards éventuels ; (2) retraitements non-GAAP et add-backs récurrents ; (3) poids réel des SBC, dilution et rachats d'actions ; (4) bridge Résultat net → Cash-flow opérationnel → Owner Earnings / FCF ; (5) Capex maintenance vs Capex de croissance ; (6) verdict Propre | À surveiller | Drapeau rouge.",
  },
  {
    key: 'management_tone',
    label: 'Ton du management & promesses',
    shortDesc: 'Discours vs chiffres, changements d’indicateurs et objectifs.',
    instruction:
      "Analyse la crédibilité du management : (1) ton et confiance (prudent, défensif, promotionnel) avec citations courtes et factuelles ; (2) promesses et objectifs chiffrés annoncés avec échéance ; (3) écarts éventuels entre le discours et les chiffres comptables (BFR, marges, Capex, SBC) ; (4) indicateurs nouvellement mis en avant ou retirés ; (5) 3 questions critiques à poser au prochain conference call.",
  },
  {
    key: 'kpis_kill_switches',
    label: 'Extraction KPI & kill switches',
    shortDesc: 'Métriques maîtres de la famille et signaux d’invalidation.',
    instruction:
      "Extrais sous forme de tableaux markdown concis : (1) les KPI maîtres de la famille d'actif mentionnés dans le document (valeur exacte, période, variation vs N-1) ; (2) tout indicateur en dégradation ou proche d'un point d'inflexion ; (3) 3 à 5 propositions de kill switches mesurables [Condition | Signal concret | Seuil chiffré | Action].",
  },
];

export function formatPriceLabel(price?: number, currency = 'EUR'): string {
  if (!price || price <= 0) return 'à préciser';
  return `${price.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency.toUpperCase()}`;
}

export function buildDocumentsContextBlock(
  documents?: Array<CompanyDocument & { fullText?: string }>,
  maxChars = 16000
): string {
  if (!documents || documents.length === 0) return '';
  const parts: string[] = [];
  let used = 0;

  for (const doc of documents) {
    if (doc.includeInAnalysis === false) continue;

    if (doc.summaries && doc.summaries.length > 0) {
      for (const s of doc.summaries) {
        const header = `### Document : ${doc.title} (${doc.formType}, ${doc.filingDate}) — ${s.label}\n`;
        const remaining = maxChars - used - header.length;
        if (remaining < 200) break;
        const body = s.contentMd.slice(0, remaining);
        parts.push(header + body);
        used += header.length + body.length + 2;
      }
    }

    if (doc.fullText && doc.fullText.trim().length > 0 && used < maxChars - 300) {
      const header = `### Extrait direct du document rattaché : ${doc.title} (${doc.formType}, ${doc.filingDate})\n`;
      const remaining = Math.min(8000, maxChars - used - header.length);
      if (remaining >= 200) {
        const body = doc.fullText.trim().slice(0, remaining);
        parts.push(header + body);
        used += header.length + body.length + 2;
      }
    }

    if (used >= maxChars) break;
  }

  if (parts.length === 0) return '';
  return `\nDOCUMENTS & SYNTHÈSES RATTACHÉS AU DOSSIER (source prioritaire à citer et auditer) :\n${parts.join('\n\n')}\n`;
}

export function buildScreeningPrompt(ctx: PromptCompanyContext): string {
  const ticker = ctx.ticker || 'TICKER';
  const name = ctx.name || ticker;
  const priceLabel = formatPriceLabel(ctx.price, ctx.currency);

  return `Produis un screening ultra-concis (250 mots maximum) sur ${name} (${ticker}).
Prix indicatif : ${priceLabel}. Secteur : ${ctx.sector || 'à préciser'}.

RÈGLES ABSOLUES :
- Zéro chiffre inventé : chaque donnée chiffrée porte son exercice/période et son statut [VÉRIFIÉ], [ESTIMÉ] ou [MANQUANT].
- Famille d'actif avant tout ratio : ${FAMILY_FORBIDDEN[ctx.family]}

STRUCTURE IMPÉRATIVE (4 points exacts) :
1. Famille d'actif (1. Actifs | 2. Fonds propres | 3. Promesse | 4. Bénéfices) + compréhensibilité du modèle & moat probable (2 phrases max). Famille pressentie : ${ctx.family}.
2. Check rapide des filtres adaptés à la famille (réponds OUI / NON / LIMITE / ND + chiffre + exercice) :
   - Actifs : décote NAV conservatrice / qualité & durée de vie des réserves / coût de production vs pairs / LTV & bilan / Capex maintenance vs croissance.
   - Fonds propres : ROE ou ROTE durable / ratio NPL & couverture / CET1 ou solvabilité / P-TBV vs ROE.
   - Promesse : croissance organique CA ou ARR / marge brute & tendance / trésorerie & runway / maîtrise de la dilution & SBC / EV-Sales ou EV-Gross Profit.
   - Bénéfices : croissance CA ≥ 10 % / FCF normalisé ≥ 10 % / ROCE moyen > 15 % / Dette nette / FCF < 5 / dilution nette ≤ 0 % / marge FCF > 10 % / conversion FCF/RN ≥ 80 %.
3. Bear case probable (Cyclique vs Structurel) & risque éliminatoire éventuel (opacité comptable, risque binaire FDA/litige existentiel, levier excessif).
4. Verdict tranché : « Mérite un Deep Dive (45 min) ? OUI / NON » + justification en 1 phrase.`;
}

export function buildThesisPrompt(ctx: PromptCompanyContext): string {
  const ticker = ctx.ticker || 'TICKER';
  const name = ctx.name || ticker;
  const docsBlock = buildDocumentsContextBlock(ctx.documents);
  const priceLabel = formatPriceLabel(ctx.price, ctx.currency);

  return `Produis une **fiche thèse d'investissement ultra-synthétique de 250 mots maximum** (prête pour un comité d'investissement 1 page) sur ${name} (${ticker}) — famille pressentie : ${ctx.family}, secteur : ${ctx.sector || 'à préciser'}, cours actuel : ${priceLabel}.

RÈGLES ABSOLUES :
- **250 mots maximum au total** (hors en-têtes courts). Chaque phrase doit compter, zéro remplissage.
- Zéro chiffre inventé : appuie-toi sur les documents investisseurs, derniers earnings trimestriels et sources primaires vérifiables. Balise [VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT].
- Famille d'actif avant tout ratio : ${FAMILY_FORBIDDEN[ctx.family]}
- Neutralité stricte : expose le meilleur argument haussier ET le meilleur argument baissier.
${docsBlock}
STRUCTURE IMPÉRATIVE (5 blocs courts) :
# Verdict & décision
Décision (Conviction forte | À approfondir | Watchlist | Rejet) + ce qu'on achète vraiment en 1–2 phrases.

# Variant perception & catalyseur
Ce que le marché intègre vs notre différence opérationnelle + catalyseur daté.

# Moat & Bear case
Moat en 2 phrases chiffrées + Bear case (cyclique ou structurel) en 2 phrases.

# Valorisation & sizing
Score indicatif (Quanti /10 | Quali /10 | Global /10), méthode adaptée, potentiel Bear/Base/Bull (seuil Bear ≥ 6 %/an) et sizing cible.

# Kill switches (3 max)
3 faits chiffrés précis qui invalident immédiatement la thèse.`;
}

export function buildDeepDivePrompt(ctx: PromptCompanyContext): string {
  const ticker = ctx.ticker || 'TICKER';
  const name = ctx.name || ticker;
  const docsBlock = buildDocumentsContextBlock(ctx.documents);
  const priceLabel = formatPriceLabel(ctx.price, ctx.currency);

  return `RÔLE & TON
Tu es un analyste actions indépendant, pédagogue et pragmatique.
Ta mission : produire une analyse complète et vivante de ${name} (${ticker}) — cours actuel : ${priceLabel}, famille pressentie : ${ctx.family}, secteur : ${ctx.sector || 'à préciser'} — directement affichée dans une application web interactive (encarts, tableaux, graphiques, simulateur DCF).

Style obligatoire :
- Français simple, direct, concret. Zéro remplissage, zéro jargon inutile.
- Si un terme technique est indispensable (FCF, ROIC, P/TBV, dilution, SBC…), explique-le en quelques mots concrets la première fois.
- Paragraphes courts (3 à 4 lignes max), sous-titres clairs, chiffres mis en relief, tableaux sobres (5 colonnes max).

SOURCES & RÈGLES DE FIABILITÉ
Croise par ordre de priorité :
1. Les documents stockés dans l'application (rapports annuels 10-K/URD, résultats trimestriels, présentations, transcripts).
2. Les sources primaires officielles (page Investor Relations, communiqués, dépôts SEC/AMF).
3. Les agrégateurs financiers (Yahoo Finance, Google Finance, Stock Analysis, Macrotrends, etc.) pour recouper l'historique 5 ans, les multiples et les pairs.

Règles strictes :
- Zéro chiffre inventé. Chaque chiffre important indique sa période/exercice et son statut court : [VÉRIFIÉ], [ESTIMÉ] ou [MANQUANT] (précise l'impact si une donnée manque).
- Famille d'actif avant tout ratio : ${FAMILY_FORBIDDEN[ctx.family]}
  • Bénéfices : FCF, marge opé., ROIC, P/E normalisé, EV/EBIT.
  • Actifs : NAV/ANR, FFO/AFFO, dette/actifs, coût de production.
  • Fonds propres : ROE/ROTE, solvabilité (CET1), P/TBV.
  • Promesse : croissance CA/ARR, marge brute, cash burn/runway, dilution, EV/Gross Profit.
- Neutralité totale : présente les vrais points forts ET les vrais défauts au même niveau. Ne fabrique aucun faux problème si l'entreprise est saine.
${docsBlock}
STRUCTURE IMPÉRATIVE DU RAPPORT (utilise EXACTEMENT les 9 titres # de niveau 1 ci-dessous)

# 1. En bref & ce que fait vraiment l'entreprise
- Présentation concrète en 3 phrases : qui est ${name}, ce qu'elle vend, à quels clients.
- Comment l'argent rentre : vente directe, services, après-vente, abonnements, contrats longs, financement…
- Famille d'actif retenue (${ctx.family} ou ajustée si hybride) + en 2 lignes pourquoi c'est la bonne manière de l'évaluer (et quel ratio éviter).
- Encart « En résumé » : 3 chiffres clés + ce qui rend ce dossier intéressant + la principale réserve.

# 2. Pourquoi ce secteur & découpage par division
- Contexte sectoriel rapide (5 lignes max) : pourquoi ce métier est structurellement bon, moyen ou cyclique, et où l'entreprise se place dans la chaîne de valeur.
- Une sous-section (##) par grande division / segment :
  • Ce qu'elle vend et à qui ;
  • Poids dans le CA et la marge opérationnelle ;
  • Sa dynamique réelle et ses 2 principaux concurrents.
- Tableau récapitulatif : [Segment | Poids CA | Marge | Dynamique | Récurrence / cycle].

# 3. Direction, actionnariat & crédibilité
- Qui dirige (CEO / fondateur), depuis quand, ce qu'il a réellement accompli.
- Détention du capital (skin in the game) et principaux actionnaires.
- La rémunération récompense-t-elle la création de valeur durable ou le court terme ?
- Tableau « Annoncé vs Réalisé » (3 à 5 lignes) : [Objectif | Échéance | Résultat réel | Statut : Tenu / Partiel / Manqué / En cours].

# 4. Avantages concurrentiels (Moat) & concurrence
- Pourquoi les clients restent (ou partent) : coûts de changement, réseau, marque, échelle, technologie, régulation.
- Preuve chiffrée sur 5 ans (marge brute, rentabilité du capital ou part de marché vs pairs).
- Comparaison directe : qu'est-ce que ${name} fait mieux (et moins bien) que ses 2 ou 3 concurrents majeurs ?

# 5. Le point qui change tout (piège ou avantage caché)
- Identifie ce qu'une lecture rapide sur Yahoo Finance ou un agrégateur rate :
  • Y a-t-il un chiffre trompeur dans les comptes (acquisition, dilution, dette cachée, mise en équivalence, capex de croissance confondu avec du maintien, cycle haut pris pour la norme) ?
  • Ou un levier mal compris par le marché (mix qui monte en gamme, carnet de commandes, récurrence sous-estimée) ?
- Explique la mécanique simplement, avec un exemple chiffré lisible.

# 6. Risques concrets & stress-tests
- La vraie menace majeure (rupture technologique/IA, concurrence, régulation, cycle, bilan) expliquée sans langue de bois.
- 2 à 3 stress-tests concrets adaptés à ${name} (ex. récession, baisse des prix/volumes, hausse des taux/inflation, perte d'un gros client) : impact estimé sur les marges, le cash et la dette.
- Historique des grandes baisses boursières : ce qui les a déclenchées et si la machine à cash est restée intacte ensuite.
- Verdict : risque temporaire ou dégradation durable ?

# 7. Potentiel de croissance, chiffres clés & dividendes
- Moteurs de croissance à 3–10 ans (tendances de fond, pricing power, nouveaux produits/marchés, carnet de commandes) et freins crédibles.
- Lecture simple des 5 dernières années : évolution du CA, des marges, du cash disponible (FCF) et de la dette.
- Usage du cash : dividendes (rendement, régularité, soutenabilité), rachats d'actions (à bon prix ?), acquisitions.
- Contrôle comptable rapide et honnête : qualité des bénéfices, créances clients, SBC/dilution, hors-bilan. Verdict : Propre | À surveiller | Drapeau rouge.

# 8. Ma thèse d'investissement & ce qui me ferait changer d'avis
- Thèse en 3 phrases simples : qualité du business, ce que le marché intègre déjà, et pourquoi le prix actuel offre (ou non) une marge de sécurité.
- Encart « Ce qui ferait bouger le cours » : 1 ou 2 catalyseurs concrets et datables.
- **3 à 5 « signaux d'alerte » (Kill switches max 5)** chiffrés et faciles à vérifier chaque trimestre.
- 3 vraies questions à poser au management lors du prochain call.
- Décision provisoire : Conviction forte | À approfondir | Watchlist | Rejet (+ poids cible indicatif).

# 9. Valorisation, multiples & mon juste prix
- Comparables directs : tableau [Société | Croissance | Marge | Rentabilité | Multiple] (2 à 4 pairs).
- Valorisation actuelle face à sa moyenne sur 5–10 ans (cher, normal ou bradé — et pourquoi).
- Reverse Valuation en 2 lignes : ce qu'il faut que ${name} réussisse pour justifier ${priceLabel}.
- 3 scénarios chiffrés (Prudent / Central / Optimiste) avec hypothèses explicites, probabilités, prix cible et rendement annuel estimé sur 5 ans.
- Conclusion actionnable : **« À quel prix l'acheter pour viser un rendement satisfaisant (avec marge de sécurité) ? »**
- Liste courte des sources utilisées + données [MANQUANT] à vérifier dans le prochain rapport.`;
}

export function buildSuiviPrompt(ctx: PromptCompanyContext, quarter?: string): string {
  const ticker = ctx.ticker || 'TICKER';
  const name = ctx.name || ticker;
  const docsBlock = buildDocumentsContextBlock(ctx.documents, 4000);
  const ksBlock =
    ctx.killSwitches && ctx.killSwitches.length > 0
      ? ctx.killSwitches
          .map((k) => `- ${k.name} (seuil d'alerte : ${k.threshold}, statut actuel : ${k.status}, dernière valeur : ${k.value || '—'})`)
          .join('\n')
      : '- Aucun kill switch configuré (signale-le explicitement avant de conclure).';

  return `Si la thèse initiale ou les Kill Switches manquent dans le prompt et sont introuvables dans les documents joints, demande-les d'abord avant de conclure.
Dossier suivi : ${name} (${ticker}) — Famille : ${ctx.family}${quarter ? ` — Trimestre ciblé : ${quarter}` : ''}.

Kill switches actifs :
${ksBlock}
${docsBlock}
Produis EXACTEMENT 5 blocs :

1. Chiffres clés & KPI maîtres vs attentes : tableau [Métrique famille | Réalisé | Vs N-1 | Vs Consensus/Guidance | Commentaire 1 phrase] + guidance (relevée / maintenue / abaissée).
2. Check-up des Kill Switches : pour chaque Kill Switch, indique VERT (RAS) | ORANGE (vigilance) | ROUGE (seuil franchi) avec le chiffre exact du trimestre (et son statut [VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT]).
3. Incident temporaire ou dégradation structurelle & Ton du management : confrontation discours conf call vs MD&A / chiffres (BFR, SBC, Capex, NPL, changements d'indicateurs).
4. Impact thèse, Bear Case & Décision : évolution Bear Case & Upsell, impact thèse (Renforcée / Intacte / Fragilisée / Invalidée), question critique pour le prochain trimestre.
5. Bloc prêt pour le Google Sheet (onglet Suivi Trimestriel) : résumé strict en 3 lignes max + valeurs exactes pour : Famille d'actif | KPI maître famille | Capex maint. vs crois. / Normalisation | Incident temporaire ou structurel ? | Guidance modifiée | Test Kill Switches | Impact Thèse | Décision (Conserver / Renforcer / Alléger / Vendre / Passer à l'achat / Attendre).`;
}

export interface LibraryPromptMeta {
  key: LibraryPromptKey;
  title: string;
  subtitle: string;
  category?: string;
  inputLabel?: string;
  inputPlaceholder?: string;
  inputMultiline?: boolean;
}

export const LIBRARY_PROMPTS_META: LibraryPromptMeta[] = [
  {
    key: 'A',
    title: 'Déconstruction sectorielle « zéro chiffre »',
    subtitle: 'Écosystème, chaîne de valeur, économie unitaire et vulnérabilités structurelles.',
    category: 'Secteur',
  },
  {
    key: 'B',
    title: 'Audit des anomalies chiffrées & chronologie des paniques',
    subtitle: 'Explique chaque inflexion majeure et compare aux paniques historiques du titre.',
    category: 'Audit',
    inputLabel: 'Dates ou anomalies chiffrées à auditer',
    inputPlaceholder: 'ex. marge brute en baisse au T2 2024, chute du titre -35 % en oct. 2022…',
    inputMultiline: true,
  },
  {
    key: 'C',
    title: 'Triangulation neutre des risques',
    subtitle: 'Opérationnel, financier et externe/structurel sans red flag artificiel.',
    category: 'Risques',
  },
  {
    key: 'D',
    title: 'Audit du dirigeant & suivi « promesses vs réalisations »',
    subtitle: 'Historique, alignement, rémunération et tableau des objectifs tenus ou manqués.',
    category: 'Direction',
    inputLabel: 'Nom du CEO / dirigeant',
    inputPlaceholder: 'ex. Sundar Pichai, Christophe Fouquet…',
    inputMultiline: false,
  },
  {
    key: 'E',
    title: 'Relance « surlignage & pensée sur plusieurs niveaux »',
    subtitle: 'Conséquences de second ordre à 12 mois, 5 ans et 10 ans sur vos extraits choisis.',
    category: 'Réflexion',
    inputLabel: 'Passages surlignés ou extraits à approfondir',
    inputPlaceholder: 'Collez ici des passages du deep dive ou utilisez « Vers E » depuis le lecteur…',
    inputMultiline: true,
  },
];

export function renderCustomLibraryPrompt(
  template: string,
  ctx: PromptCompanyContext,
  customInput = ''
): string {
  const ticker = ctx.ticker || 'TICKER';
  const name = ctx.name || ticker;
  const priceLabel = formatPriceLabel(ctx.price, ctx.currency);
  const input = customInput.trim();
  const hasEntryPlaceholder = /\{\{\s*entree\s*\}\}/i.test(template);

  let rendered = template
    .replace(/\{\{\s*nom\s*\}\}/gi, name)
    .replace(/\{\{\s*ticker\s*\}\}/gi, ticker)
    .replace(/\{\{\s*famille\s*\}\}/gi, ctx.family)
    .replace(/\{\{\s*secteur\s*\}\}/gi, ctx.sector || 'à préciser')
    .replace(/\{\{\s*cours\s*\}\}/gi, priceLabel)
    .replace(/\{\{\s*entree\s*\}\}/gi, input || '[aucun élément saisi]');

  if (!hasEntryPlaceholder && input) {
    rendered += `\n\nÉléments / précisions fournis par l'utilisateur :\n${input}`;
  }

  const docsBlock = buildDocumentsContextBlock(ctx.documents, 4500);
  if (docsBlock) {
    rendered += `\n${docsBlock}`;
  }
  return rendered.trim();
}

export function buildLibraryPrompt(
  key: LibraryPromptKey,
  ctx: PromptCompanyContext,
  customInput = ''
): string {
  const ticker = ctx.ticker || 'TICKER';
  const name = ctx.name || ticker;
  const docsBlock = buildDocumentsContextBlock(ctx.documents, 4500);
  const input = customInput.trim();

  if (key === 'A') {
    return `Agis comme un stratège industriel senior. Produis une déconstruction sectorielle « zéro chiffre » sur le métier et la chaîne de valeur de ${name} (${ticker}, secteur : ${ctx.sector || 'à préciser'}, famille : ${ctx.family}).

Règle stricte : n'utilise AUCUN chiffre, pourcentage ou montant financier dans cette réponse (ni cours, ni marge, ni taille de marché). Concentre-toi exclusivement sur les mécanismes économiques réels.
${docsBlock}
Structure imposée :
# 1. Qui crée vraiment la valeur dans la chaîne ?
Cartographie amont → cœur → aval, goulets d'étranglement et qui capte le pouvoir de négociation.
# 2. Ce qui fait réellement gagner ou perdre un acteur
Coûts de changement, habitudes client, effets de réseau, économies d'échelle locales vs mondiales, régulation.
# 3. Unit economics qualitatively (sans chiffre)
Ce qu'un client achète vraiment, récurrence naturelle, intensité en capital et en talents pour croître.
# 4. Vulnérabilités structurelles & substituts
Conditions dans lesquelles le modèle devient obsolète ou banalisé (technologie, IA, changement d'usage, désintermédiation).
# 5. Ce que les investisseurs superficiels confondent souvent
Trois biais d'analyse classiques propres à ce secteur.`;
  }

  if (key === 'B') {
    return `Agis comme un analyste forensic & historien boursier. Audite les anomalies chiffrées et la chronologie des paniques de marché pour ${name} (${ticker}, famille : ${ctx.family}).
${input ? `\nPistes / dates / anomalies fournies par l'analyste :\n${input}\n` : ''}
Règles : chaque donnée chiffrée porte sa période et son statut [VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT]. Zéro spéculation présentée comme un fait.
${docsBlock}
Structure imposée :
# 1. Inflexions & anomalies opérationnelles majeures (5–10 ans)
Pour chaque rupture (CA, marge brute, BFR, FCF, SBC, Capex, NPL, dilution) : date | ampleur | explication réelle (comptable, cyclique, M&A, change ou opérationnelle).
# 2. Chronologie des fortes baisses boursières
Tableau : [Période | Amplitude approx. | Déclencheur | Nature (spécifique / sectoriel / macro) | Issue (temporaire / structurel)].
# 3. Ce qui sépare une vraie panique temporaire d'un piège structurel
Applique une grille stricte à ${name} et indique quels signaux précoces surveiller en priorité.
# 4. Données manquantes ou zones d'ombre à vérifier dans les 10-K/URD`;
  }

  if (key === 'C') {
    return `Produis une triangulation neutre des risques en 3 couches sur ${name} (${ticker}, famille : ${ctx.family}, secteur : ${ctx.sector || 'à préciser'}).

Neutralité stricte : ne fabrique aucun red flag artificiel si le bilan ou la gouvernance sont sains. Distingue clairement probabilité, impact et réversibilité.
${docsBlock}
Structure imposée :
# 1. Couche opérationnelle
Érosion du moat, saturation, concurrence, pression marges, et KPI critique propre à la famille (${ctx.family}).
# 2. Couche financière
Liquidité, mur de dette, covenants, taux, dilution/SBC, hors-bilan (écris explicitement « Risque financier faible » si le bilan est sain).
# 3. Couche externe & structurelle
Régulation, litiges, fiscalité, disruption IA/techno, géopolitique, transition climatique.
# 4. Matrice de synthèse
Tableau : [Risque | Couche | Probabilité (Faible/Moy/Élevée) | Impact | Réversible / Irréversible | Signal d'alerte avancé].
# 5. Verdict global de résilience à 10 ans
La capacité à générer du cash reste-t-elle intacte si les risques cycliques se matérialisent ?`;
  }

  if (key === 'D') {
    const ceoLabel = input || 'le dirigeant actuel (à identifier précisément)';
    return `Produis un audit factuel du dirigeant et de l'allocation du capital de ${name} (${ticker}), centré sur : ${ceoLabel}.

Règles : distingue les faits vérifiables des appréciations. Chaque objectif chiffré porte son statut [VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT].
${docsBlock}
Structure imposée :
# 1. Profil, parcours & alignement
Ancienneté, style de management, détention capitalistique (skin in the game), structure de rémunération (incite-t-elle au FCF/ROIC ou à des métriques manipulables type CA/EBITDA ajusté ?).
# 2. Historique d'allocation du capital (5–10 ans)
M&A (prix payés, intégration, dépréciations), rachats d'actions (timing vs valeur intrinsèque), dividendes, Capex de croissance.
# 3. Tableau « Promesses vs Réalisations »
[Objectif annoncé | Date / échéance | Réalisé & écart | Statut : Tenu / Partiel / Manqué / En cours].
# 4. Cohérence discours vs comptabilité
Signaux de langage promotionnel, changements d'indicateurs non-GAAP, gestion du BFR/SBC en fin de période.
# 5. Verdict Crédibilité & Gouvernance
Score qualitatif synthétique (Exemplaire | Solide | À surveiller | Préoccupant) + 3 questions directes à poser au CEO.`;
  }

  // Module E
  return `Tu es un sparring-partner buy-side de haut niveau. Pratique une pensée sur plusieurs niveaux (second-order & third-order thinking) sur les passages surlignés suivants tirés de mon analyse de ${name} (${ticker}, famille : ${ctx.family}).

Passages surlignés / extraits à creuser :
${input ? `"""\n${input}\n"""` : '"""\n[Aucun extrait collé — analyse les hypothèses centrales les plus déterminantes de la thèse]\n"""'}
${docsBlock}
Structure imposée :
# 1. Ce que ce passage implique vraiment (1er niveau)
Fait brut, hypothèse implicite cachée derrière la formulation, et ce qui doit être vrai pour que l'affirmation tienne.
# 2. Conséquences de 2e et 3e niveau
- À 12 mois : réaction probable des clients, concurrents et du marché.
- À 5 ans : impact sur les marges, le ROIC/ROE, le besoin en capital et le pouvoir de prix.
- À 10 ans : effet cumulé sur la position concurrentielle et la pérennité du moat.
# 3. Contre-hypothèse la plus solide (Steelman bear)
Présente le meilleur argument opposé sans caricature.
# 4. Preuve mesurable à chercher maintenant
Indicateur exact, document officiel ou donnée terrain permettant de trancher rapidement cette hypothèse.`;
}
