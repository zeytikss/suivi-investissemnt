import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  extractUploadedDocumentText,
  fetchEdgarDocumentText,
  fetchEdgarFilings,
  fetchPublicDocumentUrl,
  runAiSummarizeDoc,
  searchInvestorRelations,
  type EdgarFilingItem,
} from '../lib/aiApi';
import { todayIsoDate } from '../lib/constants';
import { getStoredDocumentStatusMap } from '../lib/documentVault';
import { DOCUMENT_SUMMARY_PRESETS } from '../lib/prompts';
import type {
  CompanyDocument,
  CompanyRecord,
  DocumentSummary,
  DocumentSummaryPresetKey,
  TranscriptSearchResult,
} from '../types/app';

interface StoredDocPayload {
  text: string;
  fileBlob?: Blob;
  fileName?: string;
  mimeType?: string;
}

interface DocumentsTabProps {
  company: CompanyRecord;
  isCloudSynced: boolean;
  onUpdateDocuments: (docs: CompanyDocument[]) => Promise<void>;
  onSaveDocContent: (
    companyId: string,
    docId: string,
    payload: StoredDocPayload
  ) => Promise<'cloud' | 'local'>;
  onLoadDocContent: (companyId: string, docId: string) => Promise<StoredDocPayload | null>;
  onDeleteDocContent: (companyId: string, docId: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const DOC_TYPES = [
  'URD',
  '10-K',
  '10-Q',
  'Rapport annuel',
  'Trimestriel',
  'Transcript',
  'Présentation',
  'Communiqué',
  'Note interne',
  'Autre',
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
}

export function DocumentsTab({
  company,
  isCloudSynced,
  onUpdateDocuments,
  onSaveDocContent,
  onLoadDocContent,
  onDeleteDocContent,
  onNotify,
}: DocumentsTabProps) {
  const docs = company.documents || [];

  // Statut réel du coffre permanent (textes & fichiers originaux persistés)
  const [vaultStatus, setVaultStatus] = useState<
    Record<string, { hasText: boolean; hasFile: boolean; textLength: number }>
  >({});
  const [dragActive, setDragActive] = useState(false);

  // Prévisualisation d'un document stocké
  const [previewDoc, setPreviewDoc] = useState<{
    doc: CompanyDocument;
    text: string;
    loading: boolean;
  } | null>(null);
  const [previewQuery, setPreviewQuery] = useState('');

  // SEC EDGAR
  const [loadingEdgar, setLoadingEdgar] = useState(false);
  const [edgarMessage, setEdgarMessage] = useState<string | null>(null);
  const [edgarCompanyTitle, setEdgarCompanyTitle] = useState<string | null>(null);
  const [edgarFilings, setEdgarFilings] = useState<EdgarFilingItem[]>([]);
  const [busyFilingId, setBusyFilingId] = useState<string | null>(null);
  const [selectedEdgarIds, setSelectedEdgarIds] = useState<string[]>([]);
  const [summarizeEdgarBatch, setSummarizeEdgarBatch] = useState(false);
  const [edgarBatchProgress, setEdgarBatchProgress] = useState<{ done: number; total: number } | null>(null);

  // Recherche unifiée : Page Investor Relations officielle, PDF, SEC & Transcripts
  const [customIrUrl, setCustomIrUrl] = useState(() => {
    try {
      return localStorage.getItem(`pilotage_ir_url_${company.ticker}`) || '';
    } catch {
      return '';
    }
  });
  const [detectedIrUrl, setDetectedIrUrl] = useState<string | null>(null);
  const [transcriptQuarter, setTranscriptQuarter] = useState('');
  const [transcriptDocType, setTranscriptDocType] = useState<
    'all' | 'transcript' | 'release' | 'presentation' | 'filing'
  >('all');
  const [searchingWeb, setSearchingWeb] = useState(false);
  const [webNote, setWebNote] = useState<string | null>(null);
  const [webBlocked, setWebBlocked] = useState(false);
  const [webResults, setWebResults] = useState<TranscriptSearchResult[]>([]);
  const [webQuickLinks, setWebQuickLinks] = useState<TranscriptSearchResult[]>([]);
  const [selectedWebUrls, setSelectedWebUrls] = useState<string[]>([]);
  const [summarizeWebBatch, setSummarizeWebBatch] = useState(false);
  const [webBatchProgress, setWebBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [directUrl, setDirectUrl] = useState('');
  const [scrapingUrl, setScrapingUrl] = useState<string | null>(null);

  useEffect(() => {
    try {
      setCustomIrUrl(localStorage.getItem(`pilotage_ir_url_${company.ticker}`) || '');
    } catch {
      setCustomIrUrl('');
    }
    setDetectedIrUrl(null);
    setWebResults([]);
    setWebQuickLinks([]);
    setWebNote(null);
    setWebBlocked(false);
    setSelectedWebUrls([]);
    setSelectedEdgarIds([]);
    setEdgarFilings([]);
    setEdgarMessage(null);
  }, [company.ticker]);

  // Import texte collé
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteFormType, setPasteFormType] = useState('Transcript');
  const [pasteDate, setPasteDate] = useState(todayIsoDate());
  const [pasteText, setPasteText] = useState('');

  // Import fichier
  const [extractingFile, setExtractingFile] = useState(false);

  // Résumés IA
  const [summarizingKey, setSummarizingKey] = useState<string | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(docs[0]?.id || null);

  // Vérifie en continu quels documents ont bien leur texte complet & fichier original stockés
  useEffect(() => {
    let cancelled = false;
    getStoredDocumentStatusMap(
      company.id,
      docs.map((d) => d.id)
    ).then((map) => {
      if (!cancelled) setVaultStatus(map);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.id, docs.length]);

  const includedCount = docs.filter((d) => d.includeInAnalysis !== false).length;

  async function processUploadedFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).slice(0, 5);
    if (files.length === 0) return;

    setExtractingFile(true);
    let currentDocs = [...docs];
    let addedCount = 0;

    try {
      for (const file of files) {
        if (file.size > 50 * 1024 * 1024) {
          onNotify(`${file.name} ignoré : fichier trop lourd (max 50 Mo).`, 'error');
          continue;
        }
        const base64Data = await fileToBase64(file);
        const res = await extractUploadedDocumentText({
          fileName: file.name,
          mimeType: file.type,
          base64Data,
        });

        const docId = `doc-${Date.now()}-${addedCount}`;
        const location = await onSaveDocContent(company.id, docId, {
          text: res.text,
          fileBlob: file,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
        });

        const guessedType = /10-?k|urd|annual|annuel/i.test(file.name)
          ? /urd/i.test(file.name)
            ? 'URD'
            : /10-?k/i.test(file.name)
              ? '10-K'
              : 'Rapport annuel'
          : /10-?q|q[1-4]|t[1-4]|trim/i.test(file.name)
            ? '10-Q'
            : /transcript|call|earnings/i.test(file.name)
              ? 'Transcript'
              : /pres|slide|investor|deck/i.test(file.name)
                ? 'Présentation'
                : 'Autre';

        const newDoc: CompanyDocument = {
          id: docId,
          title: file.name.replace(/\.(pdf|txt|md|csv)$/i, ''),
          formType: guessedType,
          filingDate: todayIsoDate(),
          sourceType: 'upload',
          fileName: file.name,
          mimeType: file.type || undefined,
          fileSizeBytes: file.size,
          charCount: res.charCount,
          includeInAnalysis: true,
          hasStoredText: true,
          hasStoredFile: true,
          storedLocation: location,
          summaries: [],
          addedAt: todayIsoDate(),
        };

        currentDocs = [newDoc, ...currentDocs];
        addedCount += 1;
        setExpandedDocId(docId);
        setVaultStatus((prev) => ({
          ...prev,
          [docId]: { hasText: true, hasFile: true, textLength: res.text.length },
        }));
      }

      if (addedCount > 0) {
        await onUpdateDocuments(currentDocs);
        onNotify(
          `${addedCount} document${addedCount > 1 ? 's' : ''} stocké${addedCount > 1 ? 's' : ''} en permanence et inclus dans les analyses (${isCloudSynced ? 'cloud + navigateur' : 'coffre local navigateur'}).`,
          'success'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Échec de l'import du document.",
        'error'
      );
    } finally {
      setExtractingFile(false);
    }
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files) void processUploadedFiles(e.target.files);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      void processUploadedFiles(e.dataTransfer.files);
    }
  }

  async function handleSavePastedDoc(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = pasteText.trim();
    if (cleaned.length < 40) {
      onNotify('Collez au moins quelques paragraphes pour analyser ce document.', 'error');
      return;
    }
    const docId = `paste-${Date.now()}`;
    const storedText = cleaned.slice(0, 200_000);
    const location = await onSaveDocContent(company.id, docId, { text: storedText });

    const newDoc: CompanyDocument = {
      id: docId,
      title: pasteTitle.trim() || `${pasteFormType} (${pasteDate})`,
      formType: pasteFormType,
      filingDate: pasteDate || todayIsoDate(),
      sourceType: 'paste',
      charCount: cleaned.length,
      includeInAnalysis: true,
      hasStoredText: true,
      hasStoredFile: false,
      storedLocation: location,
      summaries: [],
      addedAt: todayIsoDate(),
    };

    await onUpdateDocuments([newDoc, ...docs]);
    setVaultStatus((prev) => ({
      ...prev,
      [docId]: { hasText: true, hasFile: false, textLength: storedText.length },
    }));
    setExpandedDocId(docId);
    setPasteOpen(false);
    setPasteTitle('');
    setPasteText('');
    onNotify('Document stocké en permanence et actif pour la thèse et le deep dive.', 'success');
  }

  async function handleToggleIncludeInAnalysis(docId: string) {
    const nextDocs = docs.map((d) =>
      d.id === docId ? { ...d, includeInAnalysis: d.includeInAnalysis === false ? true : false } : d
    );
    await onUpdateDocuments(nextDocs);
  }

  async function handleChangeDocType(docId: string, nextType: string) {
    const nextDocs = docs.map((d) => (d.id === docId ? { ...d, formType: nextType } : d));
    await onUpdateDocuments(nextDocs);
  }

  async function handlePreviewStoredDoc(doc: CompanyDocument) {
    setPreviewQuery('');
    setPreviewDoc({ doc, text: '', loading: true });
    let stored = await onLoadDocContent(company.id, doc.id);
    if (!stored?.text && doc.sourceType === 'sec_edgar' && doc.url) {
      try {
        const fetched = await fetchEdgarDocumentText(doc.url);
        await onSaveDocContent(company.id, doc.id, { text: fetched.text });
        stored = { text: fetched.text };
      } catch {
        // fallback empty message
      }
    }
    setPreviewDoc({
      doc,
      text: stored?.text || '',
      loading: false,
    });
  }

  async function handleDownloadOriginal(doc: CompanyDocument) {
    const stored = await onLoadDocContent(company.id, doc.id);
    if (stored?.fileBlob) {
      const url = URL.createObjectURL(stored.fileBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = stored.fileName || doc.fileName || `${doc.title}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    if (stored?.text) {
      const blob = new Blob([stored.text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${doc.title.replace(/[^a-z0-9-_]+/gi, '_')}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    onNotify('Fichier original indisponible localement.', 'info');
  }

  async function handleFetchEdgar() {
    setLoadingEdgar(true);
    setEdgarMessage(null);
    setEdgarFilings([]);
    setSelectedEdgarIds([]);
    try {
      const res = await fetchEdgarFilings(company.ticker);
      if (!res.found) {
        setEdgarMessage(
          res.message ||
            "Émetteur non trouvé dans SEC EDGAR. Importez votre URD, présentation ou transcript directement dans le coffre ci-dessus."
        );
        setEdgarCompanyTitle(null);
        return;
      }
      setEdgarCompanyTitle(res.companyTitle);
      setEdgarFilings(res.filings);
      if (res.filings.length === 0) {
        setEdgarMessage('Aucun dépôt 10-K, 10-Q, 20-F, 8-K ou DEF 14A récent trouvé.');
      }
    } catch (err) {
      setEdgarMessage(
        err instanceof Error ? err.message : 'Erreur lors de la consultation de SEC EDGAR.'
      );
    } finally {
      setLoadingEdgar(false);
    }
  }

  async function handleBatchArchiveEdgar(filingsToArchive: EdgarFilingItem[], withSummary: boolean) {
    if (filingsToArchive.length === 0) return;
    setEdgarBatchProgress({ done: 0, total: filingsToArchive.length });
    let currentDocs = [...docs];
    let okCount = 0;
    let failCount = 0;

    try {
      for (let i = 0; i < filingsToArchive.length; i++) {
        const filing = filingsToArchive[i];
        setBusyFilingId(filing.id);
        try {
          const { text, charCount } = await fetchEdgarDocumentText(filing.url);
          const docId = `edgar-${filing.id}`;
          const location = await onSaveDocContent(company.id, docId, { text });
          const existing = currentDocs.find((d) => d.id === docId);
          let nextDoc: CompanyDocument = existing
            ? { ...existing, charCount, hasStoredText: true, storedLocation: location, includeInAnalysis: true }
            : {
                id: docId,
                title: filing.title,
                formType: filing.formType,
                filingDate: filing.filingDate || todayIsoDate(),
                sourceType: 'sec_edgar',
                url: filing.url,
                charCount,
                includeInAnalysis: true,
                hasStoredText: true,
                hasStoredFile: false,
                storedLocation: location,
                summaries: [],
                addedAt: todayIsoDate(),
              };

          if (withSummary) {
            const summary = await runAiSummarizeDoc({
              preset: 'executive',
              companyName: company.name,
              ticker: company.ticker,
              family: company.family,
              documentTitle: nextDoc.title,
              formType: nextDoc.formType,
              filingDate: nextDoc.filingDate,
              documentText: text,
            });
            const entry: DocumentSummary = {
              preset: summary.preset,
              label: summary.label,
              contentMd: summary.contentMd,
              date: todayIsoDate(),
            };
            nextDoc = {
              ...nextDoc,
              summaries: [entry, ...nextDoc.summaries.filter((s) => s.preset !== 'executive')],
            };
          }

          currentDocs = existing
            ? currentDocs.map((d) => (d.id === docId ? nextDoc : d))
            : [nextDoc, ...currentDocs];
          await onUpdateDocuments(currentDocs);
          setVaultStatus((prev) => ({
            ...prev,
            [docId]: { hasText: true, hasFile: false, textLength: text.length },
          }));
          if (filingsToArchive.length === 1) setExpandedDocId(docId);
          okCount += 1;
        } catch {
          failCount += 1;
        } finally {
          setEdgarBatchProgress({ done: i + 1, total: filingsToArchive.length });
        }
      }

      setSelectedEdgarIds([]);
      if (okCount > 0) {
        onNotify(
          `${okCount} dépôt${okCount > 1 ? 's' : ''} SEC archivé${okCount > 1 ? 's' : ''}${withSummary ? ' et résumé' : ''}${failCount > 0 ? ` (${failCount} échec${failCount > 1 ? 's' : ''})` : ''}.`,
          failCount > 0 ? 'info' : 'success'
        );
      } else {
        onNotify('Impossible d’archiver les dépôts sélectionnés.', 'error');
      }
    } finally {
      setBusyFilingId(null);
      setEdgarBatchProgress(null);
    }
  }

  async function handleSearchExternal(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSearchingWeb(true);
    setWebNote(null);
    setWebBlocked(false);
    setWebResults([]);
    setWebQuickLinks([]);
    setSelectedWebUrls([]);
    try {
      const trimmedIr = customIrUrl.trim();
      if (trimmedIr) {
        try {
          localStorage.setItem(`pilotage_ir_url_${company.ticker}`, trimmedIr);
        } catch {
          // ignore
        }
      }
      const res = await searchInvestorRelations({
        ticker: company.ticker,
        name: company.name,
        irUrl: trimmedIr || undefined,
        quarter: transcriptQuarter.trim() || undefined,
        docType: transcriptDocType,
      });
      setDetectedIrUrl(res.irUrl || null);
      setWebResults(res.results || []);
      setWebQuickLinks(res.quickLinks || []);
      setWebNote(res.note || null);
      setWebBlocked(Boolean(res.directBlocked));
      if ((res.results || []).length > 0) {
        onNotify(
          `${res.results.length} source${res.results.length > 1 ? 's' : ''} trouvée${res.results.length > 1 ? 's' : ''}${res.directPdfCount ? ` (dont ${res.directPdfCount} PDF)` : ''}.`,
          'success'
        );
      } else {
        onNotify('Aucun document détecté directement ; utilisez les raccourcis ou importez le PDF.', 'info');
      }
    } catch (err) {
      setWebNote(
        err instanceof Error
          ? err.message
          : 'Impossible de lancer la recherche pour le moment.'
      );
    } finally {
      setSearchingWeb(false);
    }
  }

  async function handleBatchArchiveWeb(
    items: Array<{
      url: string;
      title?: string;
      date?: string;
      docType?: TranscriptSearchResult['docType'];
      quarter?: string;
    }>,
    withSummary: boolean
  ) {
    if (items.length === 0) return;
    setWebBatchProgress({ done: 0, total: items.length });
    let currentDocs = [...docs];
    let okCount = 0;
    let failCount = 0;
    let lastError = '';

    try {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const trimmed = item.url.trim();
        if (!trimmed) continue;
        setScrapingUrl(trimmed);
        try {
          const scraped = await fetchPublicDocumentUrl(trimmed);
          const docId = `web-${Date.now()}-${i}`;
          const location = await onSaveDocContent(company.id, docId, { text: scraped.text });

          const formTypeLabel =
            item.docType === 'transcript'
              ? 'Transcript'
              : item.docType === 'presentation'
                ? 'Présentation'
                : item.docType === 'filing'
                  ? 'Rapport annuel'
                  : 'Communiqué';

          let newDoc: CompanyDocument = {
            id: docId,
            title: (item.title || scraped.title || `${formTypeLabel} ${company.ticker}`).slice(0, 160),
            formType: item.quarter ? `${formTypeLabel} ${item.quarter}` : formTypeLabel,
            filingDate: item.date || todayIsoDate(),
            sourceType: 'paste',
            url: scraped.url,
            charCount: scraped.charCount,
            includeInAnalysis: true,
            hasStoredText: true,
            hasStoredFile: false,
            storedLocation: location,
            summaries: [],
            addedAt: todayIsoDate(),
          };

          if (withSummary) {
            const summary = await runAiSummarizeDoc({
              preset: 'executive',
              companyName: company.name,
              ticker: company.ticker,
              family: company.family,
              documentTitle: newDoc.title,
              formType: newDoc.formType,
              filingDate: newDoc.filingDate,
              documentText: scraped.text,
            });
            newDoc = {
              ...newDoc,
              summaries: [
                {
                  preset: summary.preset,
                  label: summary.label,
                  contentMd: summary.contentMd,
                  date: todayIsoDate(),
                },
              ],
            };
          }

          currentDocs = [newDoc, ...currentDocs];
          await onUpdateDocuments(currentDocs);
          setVaultStatus((prev) => ({
            ...prev,
            [docId]: { hasText: true, hasFile: false, textLength: scraped.text.length },
          }));
          if (items.length === 1) {
            setExpandedDocId(docId);
            setDirectUrl('');
          }
          okCount += 1;
        } catch (err) {
          failCount += 1;
          lastError = err instanceof Error ? err.message : 'Extraction impossible.';
        } finally {
          setWebBatchProgress({ done: i + 1, total: items.length });
        }
      }

      setSelectedWebUrls([]);
      if (okCount > 0) {
        onNotify(
          `${okCount} document${okCount > 1 ? 's' : ''} archivé${okCount > 1 ? 's' : ''} en permanence${withSummary ? ' et résumé' : ''}${failCount > 0 ? ` (${failCount} inaccessible${failCount > 1 ? 's' : ''})` : ''}.`,
          failCount > 0 ? 'info' : 'success'
        );
      } else {
        onNotify(
          lastError || 'Extraction impossible (paywall ou anti-bot). Importez le PDF ou collez le texte.',
          'error'
        );
      }
    } finally {
      setScrapingUrl(null);
      setWebBatchProgress(null);
    }
  }

  async function handleRunPresetSummary(doc: CompanyDocument, preset: DocumentSummaryPresetKey) {
    const busyKey = `${doc.id}:${preset}`;
    setSummarizingKey(busyKey);
    try {
      const stored = await onLoadDocContent(company.id, doc.id);
      let text = stored?.text || '';
      if (!text && doc.sourceType === 'sec_edgar' && doc.url) {
        const fetched = await fetchEdgarDocumentText(doc.url);
        text = fetched.text;
        await onSaveDocContent(company.id, doc.id, { text });
      } else if (!text && doc.url) {
        const scraped = await fetchPublicDocumentUrl(doc.url);
        text = scraped.text;
        await onSaveDocContent(company.id, doc.id, { text });
      }
      if (!text) {
        onNotify(
          'Texte source absent du coffre local. Réimportez le fichier pour lancer un nouveau résumé.',
          'info'
        );
        return;
      }

      const summary = await runAiSummarizeDoc({
        preset,
        companyName: company.name,
        ticker: company.ticker,
        family: company.family,
        documentTitle: doc.title,
        formType: doc.formType,
        filingDate: doc.filingDate,
        documentText: text,
      });

      const entry: DocumentSummary = {
        preset: summary.preset,
        label: summary.label,
        contentMd: summary.contentMd,
        date: todayIsoDate(),
      };

      const nextDocs = docs.map((d) =>
        d.id === doc.id
          ? {
              ...d,
              hasStoredText: true,
              summaries: [entry, ...d.summaries.filter((s) => s.preset !== preset)],
            }
          : d
      );
      await onUpdateDocuments(nextDocs);
      onNotify(`${summary.label} enregistrée et liée à la thèse et au deep dive.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Échec de la génération du résumé IA.',
        'error'
      );
    } finally {
      setSummarizingKey(null);
    }
  }

  async function handleDeleteDoc(docId: string) {
    await onDeleteDocContent(company.id, docId);
    await onUpdateDocuments(docs.filter((d) => d.id !== docId));
    setVaultStatus((prev) => {
      const next = { ...prev };
      delete next[docId];
      return next;
    });
    onNotify('Document retiré définitivement du coffre.', 'info');
  }

  async function handleDeleteSummary(docId: string, preset: DocumentSummaryPresetKey) {
    const nextDocs = docs.map((d) =>
      d.id === docId ? { ...d, summaries: d.summaries.filter((s) => s.preset !== preset) } : d
    );
    await onUpdateDocuments(nextDocs);
  }

  const previewMatches =
    previewDoc && previewQuery.trim().length >= 2
      ? previewDoc.text
          .split(/\n+/)
          .filter((p) => p.toLowerCase().includes(previewQuery.trim().toLowerCase()))
          .slice(0, 60)
      : null;

  return (
    <div className="space-y-6">
      {/* ZONE PRINCIPALE : Coffre permanent des Documents rattachés à l'entreprise */}
      <section className="editorial-sheet overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white">
          <div className="space-y-1">
            <div className="text-[11px] uppercase tracking-[0.14em] text-muted font-bold flex items-center gap-2">
              {isCloudSynced ? (
                <>
                  <Cloud className="w-3.5 h-3.5 text-emerald-600" />
                  Coffre permanent · synchronisé cloud + navigateur
                </>
              ) : (
                <>
                  <HardDrive className="w-3.5 h-3.5 text-accent" />
                  Coffre permanent · stockage local navigateur (IndexedDB)
                </>
              )}
            </div>
            <h2 className="font-editorial text-2xl font-medium text-navy">
              Documents rattachés à {company.name}
            </h2>
            <p className="text-xs text-muted max-w-2xl">
              Importez vos rapports annuels, URD, 10-K/10-Q, transcripts ou notes internes. Ils restent stockés de manière permanente et alimentent directement vos générations de <strong>Thèse</strong>, <strong>Deep Dive</strong>, <strong>Suivi</strong> et <strong>Approfondir</strong>.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0 text-xs">
            <div className="text-right">
              <div className="font-mono font-bold text-lg text-navy leading-none">
                {includedCount} / {docs.length}
              </div>
              <div className="text-[11px] text-muted mt-0.5">actifs pour l&apos;IA</div>
            </div>
          </div>
        </div>

        {/* Zone Drag & Drop d'import permanent */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`px-6 py-5 border-b border-slate-200 transition-colors ${
            dragActive ? 'bg-sky-50' : 'bg-slate-50/55'
          }`}
        >
          <div
            className={`rounded-xl border-2 border-dashed p-5 flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors ${
              dragActive ? 'border-accent bg-white' : 'border-slate-300 bg-white/80'
            }`}
          >
            <div className="flex items-center gap-3.5 text-center sm:text-left">
              <div className="w-10 h-10 rounded-lg bg-navy/5 text-navy flex items-center justify-center shrink-0">
                {extractingFile ? (
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                ) : (
                  <Upload className="w-5 h-5" />
                )}
              </div>
              <div>
                <div className="text-sm font-semibold text-navy">
                  Déposez ici vos documents PDF, TXT, MD ou CSV
                </div>
                <div className="text-xs text-muted mt-0.5">
                  Jusqu&apos;à 50 Mo par fichier · le texte intégral et le fichier original sont conservés durablement pour {company.ticker}.
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors">
                <Upload className="w-3.5 h-3.5" />
                Importer des fichiers
                <input
                  type="file"
                  multiple
                  accept=".pdf,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv"
                  onChange={handleFileInput}
                  disabled={extractingFile}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => setPasteOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-navy whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Coller un texte
              </button>
            </div>
          </div>

          {pasteOpen && (
            <form
              onSubmit={handleSavePastedDoc}
              className="mt-4 p-4 rounded-xl bg-white border border-slate-200 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-muted mb-1">Titre du document</label>
                  <input
                    type="text"
                    value={pasteTitle}
                    onChange={(e) => setPasteTitle(e.target.value)}
                    placeholder="ex. Transcript T4 2026 ou Note terrain"
                    className="w-full px-2.5 py-1.5 rounded-md border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Type</label>
                  <select
                    value={pasteFormType}
                    onChange={(e) => setPasteFormType(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-md border border-line bg-slate-50 focus:bg-white"
                  >
                    {DOC_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Date</label>
                  <input
                    type="date"
                    value={pasteDate}
                    onChange={(e) => setPasteDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-md border border-line bg-slate-50 focus:bg-white font-mono"
                  />
                </div>
              </div>
              <textarea
                rows={6}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Collez ici les passages clés, footnotes, notes d'analyste ou transcript complet…"
                className="w-full p-3 text-xs rounded-md border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent leading-relaxed"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPasteOpen(false)}
                  className="px-3.5 py-1.5 rounded-md border border-line bg-white text-xs font-semibold text-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-md bg-accent hover:bg-accent-hover text-white text-xs font-semibold"
                >
                  Stocker dans le coffre
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Liste des documents rattachés */}
        {docs.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-muted">
            Aucun document rattaché à {company.name} pour le moment. Glissez un fichier PDF/TXT ci-dessus ou importez un dépôt officiel plus bas.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {docs.map((doc) => {
              const expanded = expandedDocId === doc.id;
              const vStat = vaultStatus[doc.id];
              const isStored = Boolean(vStat?.hasText || doc.hasStoredText);
              const hasOriginalFile = Boolean(vStat?.hasFile || doc.hasStoredFile);
              const included = doc.includeInAnalysis !== false;

              return (
                <div key={doc.id} className="bg-white">
                  <div className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setExpandedDocId(expanded ? null : doc.id)}
                        aria-label="Afficher les options du document"
                        className="mt-0.5 text-muted hover:text-navy shrink-0"
                      >
                        {expanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </button>

                      <FileText className={`w-4 h-4 mt-0.5 shrink-0 ${included ? 'text-accent' : 'text-slate-400'}`} />

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedDocId(expanded ? null : doc.id)}
                            className="text-sm font-semibold text-navy hover:text-accent text-left truncate max-w-full"
                          >
                            {doc.title}
                          </button>
                          <select
                            value={DOC_TYPES.includes(doc.formType) ? doc.formType : 'Autre'}
                            aria-label="Type de document"
                            onChange={(e) => handleChangeDocType(doc.id, e.target.value)}
                            className="text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded px-1.5 py-0.5 border-0 focus:outline-none cursor-pointer"
                          >
                            {!DOC_TYPES.includes(doc.formType) && (
                              <option value={doc.formType}>{doc.formType}</option>
                            )}
                            {DOC_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="text-[11px] text-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono">{doc.filingDate}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {doc.charCount.toLocaleString('fr-FR')} car.
                            {doc.fileSizeBytes ? ` (${formatBytes(doc.fileSizeBytes)})` : ''}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              isStored ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {isStored ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" />
                                {doc.storedLocation === 'cloud' || isCloudSynced
                                  ? 'Stocké (cloud + local)'
                                  : 'Stocké en permanence'}
                              </>
                            ) : (
                              'Résumé seul'
                            )}
                          </span>
                          {doc.summaries.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-navy">
                                {doc.summaries.length} synthèse{doc.summaries.length > 1 ? 's' : ''}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 pl-7 lg:pl-0">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-navy cursor-pointer select-none whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={included}
                          onChange={() => handleToggleIncludeInAnalysis(doc.id)}
                          className="accent-[#0b192c] rounded"
                        />
                        Base des analyses
                      </label>

                      {(isStored || doc.sourceType === 'sec_edgar') && (
                        <button
                          type="button"
                          onClick={() => handlePreviewStoredDoc(doc)}
                          title="Lire le texte stocké"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-slate-100 text-[11px] font-semibold text-navy"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Lire
                        </button>
                      )}

                      {(hasOriginalFile || isStored) && (
                        <button
                          type="button"
                          onClick={() => handleDownloadOriginal(doc)}
                          title={hasOriginalFile ? "Télécharger le fichier original" : 'Télécharger le texte extrait'}
                          className="p-1.5 rounded-lg border border-line text-navy hover:bg-slate-100"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {doc.url && (
                        <a
                          href={doc.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Ouvrir la source externe"
                          className="p-1.5 rounded-lg border border-line text-navy hover:bg-slate-100"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDeleteDoc(doc.id)}
                        aria-label={`Supprimer ${doc.title}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-danger hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="px-6 pb-5 pt-3 border-t border-slate-100 bg-slate-50/45 space-y-4">
                      <div>
                        <div className="text-xs font-semibold text-navy mb-2">
                          Synthèses ciblées à la demande (1 clic)
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {DOCUMENT_SUMMARY_PRESETS.map((preset) => {
                            const busy = summarizingKey === `${doc.id}:${preset.key}`;
                            const already = doc.summaries.some((s) => s.preset === preset.key);
                            return (
                              <button
                                key={preset.key}
                                type="button"
                                disabled={Boolean(summarizingKey)}
                                onClick={() => handleRunPresetSummary(doc, preset.key)}
                                className={`text-left p-2.5 rounded-lg border transition-colors ${
                                  already
                                    ? 'bg-white border-accent/50 hover:border-accent'
                                    : 'bg-white border-line hover:border-accent/60'
                                } disabled:opacity-50`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-navy">
                                    {preset.label}
                                  </span>
                                  {busy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-accent shrink-0" />
                                  ) : (
                                    <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" />
                                  )}
                                </div>
                                <div className="text-[11px] text-muted mt-1 leading-snug">
                                  {preset.shortDesc}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {doc.summaries.length > 0 && (
                        <div className="space-y-3">
                          {doc.summaries.map((s) => (
                            <div
                              key={`${doc.id}-${s.preset}`}
                              className="bg-white border border-line rounded-lg p-4 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                                <div>
                                  <span className="text-xs font-bold text-navy">{s.label}</span>
                                  <span className="text-[11px] font-mono text-muted ml-2">
                                    {s.date}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSummary(doc.id, s.preset)}
                                  className="text-[11px] text-muted hover:text-danger"
                                >
                                  Retirer
                                </button>
                              </div>
                              <div className="markdown-prose text-sm">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                  {s.contentMd}
                                </ReactMarkdown>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SOURCES EXTERNES : Import automatique vers le coffre permanent */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        {/* SEC EDGAR */}
        <div className="card-surface p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-navy">
                Importer depuis SEC EDGAR
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Dépôts officiels 10-K, 10-Q, 20-F, 6-K, 8-K, DEF 14A archivés automatiquement dans votre coffre permanent.
              </p>
            </div>
            <button
              type="button"
              disabled={loadingEdgar}
              onClick={handleFetchEdgar}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 self-start"
            >
              {loadingEdgar ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Recherche…
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  Derniers dépôts
                </>
              )}
            </button>
          </div>

          {edgarMessage && (
            <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-line text-xs text-slate-700">
              {edgarMessage}
            </div>
          )}

          {edgarFilings.length > 0 && (() => {
            const archivedEdgarIds = new Set(docs.map((d) => d.id));
            const selectableEdgar = edgarFilings.filter((f) => !archivedEdgarIds.has(`edgar-${f.id}`));
            const allEdgarChecked =
              selectableEdgar.length > 0 && selectableEdgar.every((f) => selectedEdgarIds.includes(f.id));
            return (
              <div className="space-y-2.5">
                {edgarCompanyTitle && (
                  <div className="text-xs text-muted">
                    Émetteur : <span className="font-semibold text-navy">{edgarCompanyTitle}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 font-medium text-navy cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allEdgarChecked}
                        disabled={selectableEdgar.length === 0}
                        onChange={(e) =>
                          setSelectedEdgarIds(e.target.checked ? selectableEdgar.map((f) => f.id) : [])
                        }
                        className="accent-[#0b192c] rounded"
                      />
                      Tout sélectionner
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={summarizeEdgarBatch}
                        onChange={(e) => setSummarizeEdgarBatch(e.target.checked)}
                        className="accent-[#0284c7] rounded"
                      />
                      Résumer via IA
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyFilingId) || selectedEdgarIds.length === 0}
                    onClick={() =>
                      handleBatchArchiveEdgar(
                        edgarFilings.filter((f) => selectedEdgarIds.includes(f.id)),
                        summarizeEdgarBatch
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-navy hover:bg-slate-800 text-white text-[11px] font-semibold disabled:opacity-45 whitespace-nowrap"
                  >
                    {edgarBatchProgress ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        {edgarBatchProgress.done}/{edgarBatchProgress.total}…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        Archiver la sélection ({selectedEdgarIds.length})
                      </>
                    )}
                  </button>
                </div>

                <div className="border border-line rounded-lg overflow-hidden divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {edgarFilings.map((f) => {
                    const busy = busyFilingId === f.id;
                    const alreadyArchived = archivedEdgarIds.has(`edgar-${f.id}`);
                    const checked = selectedEdgarIds.includes(f.id);
                    return (
                      <div
                        key={f.id}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                          checked ? 'bg-sky-50/70' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            disabled={alreadyArchived || Boolean(busyFilingId)}
                            checked={checked}
                            aria-label={`Sélectionner ${f.title}`}
                            onChange={(e) =>
                              setSelectedEdgarIds((prev) =>
                                e.target.checked
                                  ? [...prev, f.id]
                                  : prev.filter((id) => id !== f.id)
                              )
                            }
                            className="accent-[#0b192c] rounded shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-navy truncate">{f.title}</div>
                            <div className="text-[11px] text-muted font-mono tabular-nums mt-0.5 flex items-center gap-1.5">
                              <span>{f.formType} · {f.filingDate}</span>
                              {alreadyArchived && (
                                <span className="font-sans text-emerald-700 font-semibold">· déjà archivé</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={f.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-md border border-line bg-white hover:bg-slate-100 text-navy"
                            aria-label="Ouvrir"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          <button
                            type="button"
                            disabled={Boolean(busyFilingId)}
                            onClick={() => handleBatchArchiveEdgar([f], summarizeEdgarBatch)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-navy text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
                          >
                            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                            {alreadyArchived ? 'MàJ' : 'Archiver'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Recherche unifiée : Page Investor Relations, PDF, communiqués & transcripts */}
        <div className="card-surface p-5 space-y-4">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-navy flex items-center gap-2">
              <Building2 className="w-4 h-4 text-accent" />
              Investor Relations, PDF &amp; transcripts
            </h3>
            <p className="text-xs text-muted">
              Scanne la page résultats / IR officielle en parallèle avec les communiqués SEC et les transcripts complets (US &amp; Europe).
            </p>
          </div>

          <form onSubmit={handleSearchExternal} className="space-y-2.5">
            <div className="relative">
              <Link2 className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={customIrUrl}
                onChange={(e) => setCustomIrUrl(e.target.value)}
                placeholder="URL de la page Investor Relations / Quarterly Results (auto-détectée si vide)…"
                className="w-full pl-8 pr-2.5 py-2 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={transcriptQuarter}
                onChange={(e) => setTranscriptQuarter(e.target.value)}
                placeholder="ex. Q3 2026 (opt.)"
                className="sm:col-span-4 px-2.5 py-2 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
              />
              <select
                value={transcriptDocType}
                onChange={(e) =>
                  setTranscriptDocType(
                    e.target.value as 'all' | 'transcript' | 'release' | 'presentation' | 'filing'
                  )
                }
                className="sm:col-span-4 px-2.5 py-2 text-xs font-medium rounded-lg border border-line bg-slate-50 focus:bg-white"
              >
                <option value="all">Tous types</option>
                <option value="release">Communiqué / Résultats</option>
                <option value="presentation">Présentation</option>
                <option value="transcript">Transcript</option>
                <option value="filing">Rapport annuel / PDF</option>
              </select>
              <button
                type="submit"
                disabled={searchingWeb}
                className="sm:col-span-4 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-60 whitespace-nowrap"
              >
                {searchingWeb ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                Rechercher
              </button>
            </div>
          </form>

          {detectedIrUrl && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted px-1">
              <span className="truncate">
                Portail IR :{' '}
                <a
                  href={detectedIrUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent hover:underline font-medium"
                >
                  {detectedIrUrl.replace(/^https?:\/\//, '').slice(0, 60)}
                </a>
              </span>
              <a
                href={detectedIrUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 text-accent hover:underline inline-flex items-center gap-1"
              >
                Ouvrir
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Link2 className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={directUrl}
                onChange={(e) => setDirectUrl(e.target.value)}
                placeholder="Archiver directement une URL précise (PDF ou HTML)…"
                className="w-full pl-8 pr-2.5 py-2 text-xs rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
              />
            </div>
            <button
              type="button"
              disabled={Boolean(scrapingUrl) || !directUrl.trim()}
              onClick={() => handleBatchArchiveWeb([{ url: directUrl }], summarizeWebBatch)}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
            >
              {scrapingUrl === directUrl.trim() && directUrl.trim() ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              Archiver
            </button>
          </div>

          {webNote && (
            <div
              className={`px-3 py-2 rounded-lg border text-[11px] leading-relaxed ${
                webBlocked
                  ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                  : 'bg-slate-50 border-line text-slate-700'
              }`}
            >
              {webNote}
            </div>
          )}

          {webResults.length > 0 && (() => {
            const archivedUrls = new Set(
              docs.map((d) => (d.url || '').split('#')[0].replace(/\/$/, '').toLowerCase()).filter(Boolean)
            );
            const isArchivedUrl = (u: string) =>
              archivedUrls.has(u.split('#')[0].replace(/\/$/, '').toLowerCase());
            const selectableWeb = webResults.filter((it) => it.scrapeable && !isArchivedUrl(it.url));
            const allWebChecked =
              selectableWeb.length > 0 && selectableWeb.every((it) => selectedWebUrls.includes(it.url));

            return (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 font-medium text-navy cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allWebChecked}
                        disabled={selectableWeb.length === 0}
                        onChange={(e) =>
                          setSelectedWebUrls(e.target.checked ? selectableWeb.map((it) => it.url) : [])
                        }
                        className="accent-[#0b192c] rounded"
                      />
                      Tout sélectionner
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={summarizeWebBatch}
                        onChange={(e) => setSummarizeWebBatch(e.target.checked)}
                        className="accent-[#0284c7] rounded"
                      />
                      Résumer via IA
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(scrapingUrl) || selectedWebUrls.length === 0}
                    onClick={() =>
                      handleBatchArchiveWeb(
                        webResults.filter((it) => selectedWebUrls.includes(it.url)),
                        summarizeWebBatch
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-navy hover:bg-slate-800 text-white text-[11px] font-semibold disabled:opacity-45 whitespace-nowrap"
                  >
                    {webBatchProgress ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        {webBatchProgress.done}/{webBatchProgress.total}…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        Archiver la sélection ({selectedWebUrls.length})
                      </>
                    )}
                  </button>
                </div>

                <div className="border border-line rounded-lg overflow-hidden divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {webResults.map((item, idx) => {
                    const isBusy = scrapingUrl === item.url;
                    const alreadyArchived = isArchivedUrl(item.url);
                    const checked = selectedWebUrls.includes(item.url);
                    const docLabel =
                      item.docType === 'transcript'
                        ? 'Transcript'
                        : item.docType === 'presentation'
                          ? 'Présentation'
                          : item.docType === 'filing'
                            ? 'Rapport'
                            : 'Communiqué';
                    return (
                      <div
                        key={`${item.url}-${idx}`}
                        className={`p-3 flex items-start justify-between gap-2 transition-colors ${
                          checked ? 'bg-sky-50/70' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          {item.scrapeable ? (
                            <input
                              type="checkbox"
                              disabled={alreadyArchived || Boolean(scrapingUrl)}
                              checked={checked}
                              aria-label={`Sélectionner ${item.title}`}
                              onChange={(e) =>
                                setSelectedWebUrls((prev) =>
                                  e.target.checked
                                    ? [...prev, item.url]
                                    : prev.filter((u) => u !== item.url)
                                )
                              }
                              className="accent-[#0b192c] rounded mt-0.5 shrink-0"
                            />
                          ) : (
                            <span className="w-3.5 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-navy line-clamp-2 leading-snug">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-muted mt-0.5 flex flex-wrap items-center gap-x-1.5">
                              <span className="font-medium text-slate-600">{docLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.source}</span>
                              {item.quarter && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">{item.quarter}</span>
                                </>
                              )}
                              {item.date && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">{item.date}</span>
                                </>
                              )}
                              {alreadyArchived && (
                                <span className="text-emerald-700 font-semibold">· déjà archivé</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-md border border-line bg-white hover:bg-slate-100 text-navy"
                            aria-label="Ouvrir"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          {item.scrapeable ? (
                            <button
                              type="button"
                              disabled={Boolean(scrapingUrl)}
                              onClick={() => handleBatchArchiveWeb([item], summarizeWebBatch)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-navy text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
                            >
                              {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                              {alreadyArchived ? 'Réarch.' : 'Archiver'}
                            </button>
                          ) : (
                            <span className="text-[10px] text-muted px-1.5">Manuel</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {webQuickLinks.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {webQuickLinks.map((ql, idx) => (
                <a
                  key={`${ql.url}-${idx}`}
                  href={ql.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line bg-slate-50 hover:bg-white text-[11px] font-medium text-navy"
                >
                  {ql.source}
                  <ExternalLink className="w-3 h-3 text-muted" />
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modal de lecture directe d'un document stocké dans le coffre */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="bg-white w-full max-w-4xl max-h-[85vh] rounded-2xl shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-navy truncate">{previewDoc.doc.title}</h3>
                <div className="text-[11px] text-muted font-mono">
                  {previewDoc.doc.formType} · {previewDoc.doc.filingDate} ·{' '}
                  {previewDoc.text.length.toLocaleString('fr-FR')} caractères stockés
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={previewQuery}
                    onChange={(e) => setPreviewQuery(e.target.value)}
                    placeholder="Chercher dans le texte…"
                    className="pl-8 pr-2.5 py-1 text-xs rounded-md border border-line bg-white focus:outline-none focus:border-accent w-48"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  aria-label="Fermer"
                  className="p-1.5 rounded-lg hover:bg-slate-200 text-navy"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 text-xs leading-relaxed text-slate-800 whitespace-pre-wrap font-sans">
              {previewDoc.loading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-muted">
                  <Loader2 className="w-4 h-4 animate-spin text-accent" />
                  Chargement depuis le coffre…
                </div>
              ) : !previewDoc.text ? (
                <div className="py-12 text-center text-muted">
                  Aucun texte brut enregistré localement pour ce document.
                </div>
              ) : previewMatches ? (
                previewMatches.length === 0 ? (
                  <div className="py-8 text-center text-muted">
                    Aucun passage ne correspond à « {previewQuery} ».
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="text-[11px] font-semibold text-accent">
                      {previewMatches.length} passage{previewMatches.length > 1 ? 's' : ''} trouvé
                      {previewMatches.length > 1 ? 's' : ''}
                    </div>
                    {previewMatches.map((para, i) => (
                      <div key={i} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        {para}
                      </div>
                    ))}
                  </div>
                )
              ) : (
                previewDoc.text.slice(0, 120_000)
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
