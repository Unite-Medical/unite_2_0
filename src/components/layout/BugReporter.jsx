import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Bug,
  Camera,
  CheckCircle2,
  Crosshair,
  ImagePlus,
  Mic,
  MicOff,
  Pencil,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { auth } from '../../lib/auth.js';
import { STAFF_ROLES } from '../../lib/staffWorkspace.js';
import {
  capturePageContext,
  describeElementTarget,
  enrichBugReport,
  fetchMyBugReports,
  getRecentBreadcrumbs,
  getRecentClientErrors,
  getRecentNetworkEvents,
  installAutoBugCapture,
  resetClientErrorState,
  submitBugReport,
  transcribeVoiceMemo,
} from '../../lib/bugCapture.js';
import './BugReporter.css';

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const MAX_SCREENSHOT_BYTES = 350_000;
const STAFF_ROUTE_RE = /^\/(?:admin|work|staff|warehouse|sales|rep)(?:\/|$)|^\/quote\/engine(?:\/|$)/;

const URGENCY = [
  { id: 'P0', label: 'Blocking me', hint: 'Can’t finish work' },
  { id: 'P1', label: 'Broken', hint: 'Feature isn’t working' },
  { id: 'P2', label: 'Minor', hint: 'Glitch or polish' },
];

const FEATURE_PRIORITY = [
  { id: 'P1', label: 'Need soon', hint: 'High team impact' },
  { id: 'P2', label: 'Nice to have', hint: 'Helpful upgrade' },
  { id: 'P3', label: 'Someday', hint: 'Low priority idea' },
];

const BUG_CHIPS = [
  'Wrong data',
  'Button didn’t work',
  'Slow / stuck',
  'Visual glitch',
  'Access / permission',
];

const FEATURE_CHIPS = [
  'Save clicks',
  'New column / filter',
  'Export / report',
  'Alert / notification',
  'Automation',
];

function deriveTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Staff bug report';
  const firstSentence = clean.split(/(?<=[.!?])\s+|\n/)[0] || clean;
  return firstSentence.length > 96 ? `${firstSentence.slice(0, 93)}...` : firstSentence;
}

function friendlyStatus(item) {
  const status = String(item?.status || 'open').toLowerCase();
  if (status === 'resolved') return { label: 'Fixed', tone: 'fixed' };
  if (status === 'in_review') return { label: 'Fix in review', tone: 'review' };
  if (status === 'ignored') return { label: 'Closed', tone: 'muted' };
  if (item?.devin_triggered) return { label: 'Devin fixing', tone: 'active' };
  return { label: 'Reported', tone: 'open' };
}

function relativeTime(iso) {
  if (!iso) return '';
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

async function capturePageScreenshot() {
  if (typeof document === 'undefined' || !document.body) return '';
  try {
    const capturePromise = (async () => {
      const { domToJpeg } = await import('modern-screenshot');
      const scrollX = Math.max(0, window.scrollX || window.pageXOffset || 0);
      const scrollY = Math.max(0, window.scrollY || window.pageYOffset || 0);
      const dataUrl = await domToJpeg(document.body, {
        scale: 0.65,
        quality: 0.62,
        width: Math.min(window.innerWidth || 1280, 1440),
        height: Math.min(window.innerHeight || 800, 900),
        style: scrollX || scrollY ? {
          transform: `translate(${-scrollX}px, ${-scrollY}px)`,
          transformOrigin: 'top left',
        } : undefined,
        filter: (node) => {
          if (!(node instanceof Element)) return true;
          return !node.classList.contains('um-bug-fab')
            && !node.classList.contains('um-bug-backdrop')
            && !node.classList.contains('um-bug-picker-shield')
            && !node.classList.contains('um-bug-picker-bar')
            && !node.classList.contains('um-bug-picker-box');
        },
      });
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') && dataUrl.length <= MAX_SCREENSHOT_BYTES) {
        return dataUrl;
      }
      return '';
    })();
    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(''), 1500));
    return await Promise.race([capturePromise, timeoutPromise]);
  } catch {
    return '';
  }
}

function drawHighlightOnScreenshot(dataUrl, rect) {
  return new Promise((resolve) => {
    if (!dataUrl || !rect || !rect.width || !rect.height) return resolve(dataUrl || '');
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const viewW = Math.min(window.innerWidth || 1280, 1440);
        const viewH = Math.min(window.innerHeight || 800, 900);
        const sx = img.width / Math.max(1, viewW);
        const sy = img.height / Math.max(1, viewH);
        const x = Math.max(2, Math.round(rect.x * sx));
        const y = Math.max(2, Math.round(rect.y * sy));
        const w = Math.max(12, Math.round(rect.width * sx));
        const h = Math.max(12, Math.round(rect.height * sy));
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = Math.max(3, Math.round(3 * sx));
        ctx.fillStyle = 'rgba(239, 68, 68, 0.12)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        const out = canvas.toDataURL('image/jpeg', 0.68);
        resolve(out.length <= MAX_SCREENSHOT_BYTES ? out : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function compressFileToDataUrl(file) {
  return new Promise((resolve) => {
    if (!file || !file.type?.startsWith('image/')) return resolve('');
    const reader = new FileReader();
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) return resolve('');
      if (src.length <= MAX_SCREENSHOT_BYTES) return resolve(src);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1280;
          const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * ratio));
          canvas.height = Math.max(1, Math.round(img.height * ratio));
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
          const out = canvas.toDataURL('image/jpeg', 0.68);
          resolve(out.length <= MAX_SCREENSHOT_BYTES ? out : '');
        } catch {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = src;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export function BugReporter() {
  const session = auth.use();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('report');
  const [category, setCategory] = useState('bug');
  const [note, setNote] = useState('');
  const [expected, setExpected] = useState('');
  const [tags, setTags] = useState([]);
  const [severity, setSeverity] = useState('P1');
  const [screenshot, setScreenshot] = useState('');
  const [rawScreenshot, setRawScreenshot] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [pickingElement, setPickingElement] = useState(false);
  const [hoverRect, setHoverRect] = useState(null);
  const [elementTarget, setElementTarget] = useState(null);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceUrl, setVoiceUrl] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [enriching, setEnriching] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [similarReports, setSimilarReports] = useState([]);
  const [editableTitle, setEditableTitle] = useState('');
  const [followUpAnswers, setFollowUpAnswers] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [reports, setReports] = useState([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [reportsError, setReportsError] = useState('');
  const panelRef = useRef(null);
  const triggerRef = useRef(null);
  const noteRef = useRef(null);
  const fileInputRef = useRef(null);
  const shieldRef = useRef(null);
  const pickerStartRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordTimerRef = useRef(null);
  const voiceUrlRef = useRef('');
  const discardVoiceOnStopRef = useRef(false);
  const voiceRequestIdRef = useRef(0);
  const transcribeIdRef = useRef(0);
  const isOpenRef = useRef(false);
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const screenshotRouteRef = useRef('');
  const screenshotManualRef = useRef(false);
  const lastSessionKeyRef = useRef('');
  const sessionKey = session ? `${session.id || ''}:${session.email || ''}:${session.role || ''}` : '';

  const isStaff = Boolean(session && STAFF_ROLES.includes(session.role));
  const isStaffRoute = STAFF_ROUTE_RE.test(pathname || '');
  const showWidget = isStaff && isStaffRoute;
  const voiceSupported = typeof window !== 'undefined'
    && typeof navigator !== 'undefined'
    && Boolean(navigator.mediaDevices?.getUserMedia && typeof window.MediaRecorder === 'function');

  const clearVoiceUrl = () => {
    transcribeIdRef.current += 1;
    setTranscribing(false);
    if (voiceUrlRef.current) {
      try {
        URL.revokeObjectURL(voiceUrlRef.current);
      } catch {
        // Ignore revoke errors.
      }
      voiceUrlRef.current = '';
    }
    setVoiceUrl('');
    setVoiceNotice('');
  };

  const stopVoice = ({ discard = true } = {}) => {
    voiceRequestIdRef.current += 1;
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    discardVoiceOnStopRef.current = discard;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // Ignore stop errors.
    }
    if (discard) {
      try {
        mediaStreamRef.current?.getTracks?.().forEach((t) => t.stop());
      } catch {
        // Ignore track cleanup errors.
      }
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
    }
    setRecordingVoice(false);
    setRecordingSec(0);
  };

  useEffect(() => {
    isOpenRef.current = open;
  }, [open]);

  useEffect(() => () => {
    isOpenRef.current = false;
    stopVoice({ discard: true });
    if (voiceUrlRef.current) {
      try {
        URL.revokeObjectURL(voiceUrlRef.current);
      } catch {
        // Ignore revoke errors.
      }
    }
  }, []);

  useEffect(() => installAutoBugCapture(), []);

  useEffect(() => {
    if (lastSessionKeyRef.current && lastSessionKeyRef.current !== sessionKey) {
      resetClientErrorState();
      stopVoice({ discard: true });
      clearVoiceUrl();
      setNote('');
      setExpected('');
      setTags([]);
      setCategory('bug');
      setSeverity('P1');
      setScreenshot('');
      setRawScreenshot('');
      screenshotRouteRef.current = '';
      screenshotManualRef.current = false;
      setAnnotating(false);
      setElementTarget(null);
      setAiResult(null);
      setSimilarReports([]);
      setEditableTitle('');
      setFollowUpAnswers({});
      setReports([]);
      setResult(null);
      setError('');
      setOpen(false);
      setPickingElement(false);
    }
    lastSessionKeyRef.current = sessionKey;
  }, [sessionKey]);

  const resetForm = () => {
    stopVoice({ discard: true });
    clearVoiceUrl();
    setNote('');
    setExpected('');
    setTags([]);
    setSeverity(category === 'feature' ? 'P2' : 'P1');
    setScreenshot('');
    setRawScreenshot('');
    screenshotRouteRef.current = '';
    screenshotManualRef.current = false;
    setAnnotating(false);
    setElementTarget(null);
    setAiResult(null);
    setSimilarReports([]);
    setEditableTitle('');
    setFollowUpAnswers({});
    setError('');
    setResult(null);
  };

  const selectCategory = (next) => {
    setCategory(next);
    setTags([]);
    setSeverity(next === 'feature' ? 'P2' : 'P1');
    setAiResult(null);
    setSimilarReports([]);
    setEditableTitle('');
    setFollowUpAnswers({});
    setError('');
    setResult(null);
  };

  const invalidateAi = () => {
    if (aiResult) {
      setAiResult(null);
      setEditableTitle('');
      setFollowUpAnswers({});
    }
  };

  const toggleTag = (label) => {
    const exists = tags.includes(label);
    if (!exists && tags.length >= 4) return;
    invalidateAi();
    setTags(exists ? tags.filter((item) => item !== label) : [...tags, label]);
  };

  const loadReports = async () => {
    setLoadingReports(true);
    setReportsError('');
    try {
      const items = await fetchMyBugReports();
      setReports(items);
    } catch (err) {
      setReportsError(err?.message || 'Could not load your reports');
    } finally {
      setLoadingReports(false);
    }
  };

  const openWidget = async () => {
    setTab('report');
    setError('');
    setAnnotating(false);
    let shouldCapture = !screenshot || (!screenshotManualRef.current && screenshotRouteRef.current !== pathname);
    if (result) {
      resetForm();
      shouldCapture = true;
    }
    if (shouldCapture) {
      setCapturing(true);
      const snap = await capturePageScreenshot();
      setScreenshot(snap);
      setRawScreenshot(snap);
      screenshotRouteRef.current = pathname;
      screenshotManualRef.current = false;
      setCapturing(false);
    }
    setOpen(true);
  };

  const closeWidget = () => {
    if (result) {
      resetForm();
    } else {
      stopVoice();
      setAnnotating(false);
    }
    setPickingElement(false);
    setOpen(false);
  };

  useEffect(() => {
    if (!showWidget) return undefined;
    const onKeyDown = (event) => {
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        if (open) {
          closeWidget();
        } else {
          openWidget();
        }
      } else if (event.key === 'Escape' && pickingElement) {
        event.preventDefault();
        setPickingElement(false);
        setHoverRect(null);
        setOpen(true);
      } else if (event.key === 'Escape' && open) {
        closeWidget();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showWidget, open, pickingElement]);

  const resolveElementUnderPoint = (clientX, clientY) => {
    const shield = shieldRef.current;
    if (shield) shield.style.pointerEvents = 'none';
    const el = document.elementFromPoint(clientX, clientY);
    if (shield) shield.style.pointerEvents = 'auto';
    if (!el || el.closest('.um-bug-picker-bar, .um-bug-picker-box, .um-bug-fab, .um-bug-backdrop')) {
      return null;
    }
    return el;
  };

  const handlePickerMove = (event) => {
    const el = resolveElementUnderPoint(event.clientX, event.clientY);
    if (!el) {
      setHoverRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const label = [
      String(el.tagName || '').toLowerCase(),
      el.id ? `#${el.id}` : '',
    ].filter(Boolean).join('');
    setHoverRect({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      label,
    });
  };

  const handlePickerDown = (event) => {
    event.preventDefault();
    event.stopPropagation();
    pickerStartRef.current = { x: event.clientX, y: event.clientY };
  };

  const handlePickerUp = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const start = pickerStartRef.current;
    pickerStartRef.current = null;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      return;
    }
    const el = resolveElementUnderPoint(event.clientX, event.clientY);
    setPickingElement(false);
    setHoverRect(null);
    if (el) {
      const info = describeElementTarget(el);
      if (info) {
        invalidateAi();
        setElementTarget(info);
        setCapturing(true);
        const snap = await capturePageScreenshot();
        const baseSnap = snap || rawScreenshot || screenshot;
        const highlighted = baseSnap ? await drawHighlightOnScreenshot(baseSnap, info.rect) : '';
        if (baseSnap) {
          setRawScreenshot(baseSnap);
          setScreenshot(highlighted || baseSnap);
          screenshotRouteRef.current = pathname;
          screenshotManualRef.current = true;
        }
        setCapturing(false);
      }
    }
    setOpen(true);
  };

  // Load image into annotation canvas whenever annotating starts
  useEffect(() => {
    if (!annotating || !screenshot || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.drawImage(img, 0, 0);
    };
    img.src = screenshot;
  }, [annotating]);

  useEffect(() => {
    if (!open) return undefined;
    const panel = panelRef.current;
    const triggerEl = triggerRef.current;
    if (tab === 'report') {
      noteRef.current?.focus();
    } else {
      panel?.focus();
    }
    const onKeyDown = (event) => {
      if (event.key !== 'Tab' || !panel) return;
      const focusables = [...panel.querySelectorAll(FOCUSABLE_SELECTOR)];
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (!pickingElement) triggerEl?.focus();
    };
  }, [open, tab]);

  const startElementPicker = () => {
    stopVoice();
    setAnnotating(false);
    setOpen(false);
    setPickingElement(true);
  };

  const canvasCoords = (event) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  };

  const onCanvasPointerDown = (event) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture?.(event.pointerId);
    drawingRef.current = true;
    const ctx = canvas.getContext('2d');
    const { x, y } = canvasCoords(event);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = Math.max(3, Math.round(canvas.width / 220));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const onCanvasPointerMove = (event) => {
    if (!drawingRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = canvasCoords(event);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const onCanvasPointerUp = () => {
    if (!drawingRef.current || !canvasRef.current) return;
    drawingRef.current = false;
    try {
      const out = canvasRef.current.toDataURL('image/jpeg', 0.68);
      if (out.length <= MAX_SCREENSHOT_BYTES) {
        setScreenshot(out);
        screenshotManualRef.current = true;
      }
    } catch {
      // Ignore canvas export error.
    }
  };

  const clearAnnotations = () => {
    if (!rawScreenshot) return;
    setScreenshot(rawScreenshot);
    if (annotating && canvasRef.current) {
      const img = new Image();
      img.onload = () => {
        const ctx = canvasRef.current?.getContext('2d');
        if (ctx && canvasRef.current) {
          canvasRef.current.width = img.width;
          canvasRef.current.height = img.height;
          ctx.drawImage(img, 0, 0);
        }
      };
      img.src = rawScreenshot;
    }
  };

  const toggleVoice = async () => {
    if (!voiceSupported || transcribing) return;
    if (recordingVoice) {
      stopVoice({ discard: false });
      return;
    }
    setError('');
    setVoiceNotice('');
    const requestId = voiceRequestIdRef.current + 1;
    voiceRequestIdRef.current = requestId;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (voiceRequestIdRef.current !== requestId || !isOpenRef.current) {
        try {
          stream.getTracks().forEach((t) => t.stop());
        } catch {
          // Ignore track stop errors.
        }
        return;
      }
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
        .find((m) => typeof window.MediaRecorder.isTypeSupported === 'function' && window.MediaRecorder.isTypeSupported(m));
      const recorder = preferredMime
        ? new window.MediaRecorder(stream, { mimeType: preferredMime })
        : new window.MediaRecorder(stream);

      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      discardVoiceOnStopRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        try {
          stream.getTracks().forEach((t) => t.stop());
        } catch {
          // Ignore track stop errors.
        }
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        if (discardVoiceOnStopRef.current) return;

        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];
        if (!blob.size) return;

        clearVoiceUrl();
        const txId = transcribeIdRef.current + 1;
        transcribeIdRef.current = txId;
        const previewUrl = URL.createObjectURL(blob);
        voiceUrlRef.current = previewUrl;
        setVoiceUrl(previewUrl);
        setTranscribing(true);
        setVoiceNotice('Transcribing voice memo…');
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => reject(new Error('read_audio_failed'));
            reader.readAsDataURL(blob);
          });
          if (transcribeIdRef.current !== txId) return;
          const res = await transcribeVoiceMemo({ audioBase64: dataUrl, mimeType });
          if (transcribeIdRef.current !== txId) return;
          const transcript = String(res?.text || '').trim();
          if (transcript) {
            invalidateAi();
            setNote((prev) => (prev.trim() ? `${prev.trim()}\n${transcript}` : transcript));
            setVoiceNotice('Voice memo transcribed and added above.');
          } else {
            setVoiceNotice('Recorded voice memo (no speech detected).');
          }
        } catch (err) {
          if (transcribeIdRef.current !== txId) return;
          setVoiceNotice('');
          setError(err?.message || 'Could not transcribe voice memo — you can still type or replay it.');
        } finally {
          if (transcribeIdRef.current === txId) {
            setTranscribing(false);
          }
        }
      };

      recorder.start(250);
      setRecordingVoice(true);
      setRecordingSec(0);
      recordTimerRef.current = setInterval(() => {
        setRecordingSec((prev) => {
          if (prev >= 89) {
            stopVoice({ discard: false });
            return 90;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      setError('Microphone permission was blocked. Allow mic access in your browser to record a voice memo.');
    }
  };

  const handlePaste = async (event) => {
    const items = [...(event.clipboardData?.items || [])];
    const imageItem = items.find((item) => item.type?.startsWith('image/'));
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (!file) return;
    event.preventDefault();
    const dataUrl = await compressFileToDataUrl(file);
    if (dataUrl) {
      setScreenshot(dataUrl);
      setRawScreenshot(dataUrl);
      screenshotManualRef.current = true;
      setAnnotating(false);
    }
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const dataUrl = await compressFileToDataUrl(file);
    if (dataUrl) {
      setScreenshot(dataUrl);
      setRawScreenshot(dataUrl);
      screenshotManualRef.current = true;
      setAnnotating(false);
    } else {
      setError('Image could not be attached (try a smaller screenshot).');
    }
    event.target.value = '';
  };

  const handleRetake = async () => {
    setOpen(false);
    setAnnotating(false);
    setCapturing(true);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const snap = await capturePageScreenshot();
    setRawScreenshot(snap);
    setScreenshot(elementTarget?.rect && snap ? await drawHighlightOnScreenshot(snap, elementTarget.rect) : snap);
    setCapturing(false);
    setOpen(true);
  };

  const handleEnrich = async () => {
    if (recordingVoice || transcribing) {
      setError('Finish or stop the voice memo before running AI polish.');
      return;
    }
    const text = note.trim();
    if (!text && !screenshot) {
      setError(category === 'feature'
        ? 'Describe the feature idea or attach a screenshot first.'
        : 'Tell us what went wrong or attach a screenshot first.');
      return;
    }
    stopVoice();
    setEnriching(true);
    setError('');
    try {
      const res = await enrichBugReport({
        category,
        severity,
        note: text,
        expected: expected.trim(),
        tags,
        route: pathname,
        ...(elementTarget ? { element_target: elementTarget } : {}),
        ...(screenshot ? { screenshot } : {}),
      });
      setSimilarReports(Array.isArray(res?.similar_reports) ? res.similar_reports : []);
      if (res?.llm_ok && res?.enriched) {
        setAiResult(res.enriched);
        setEditableTitle(res.enriched.title || deriveTitle(text));
        setFollowUpAnswers({});
      } else {
        setError('AI polish unavailable right now — you can submit directly below.');
      }
    } catch (err) {
      setError(err?.message || 'AI polish unavailable — you can submit directly below.');
    } finally {
      setEnriching(false);
    }
  };

  const submitFinal = async (event) => {
    if (event) event.preventDefault();
    if (recordingVoice || transcribing) {
      setError('Wait for the voice memo to finish transcribing before sending.');
      return;
    }
    const text = note.trim();
    if (!text && !screenshot) {
      setError(category === 'feature'
        ? 'Describe the feature idea or attach a screenshot first.'
        : 'Tell us what went wrong or attach a screenshot first.');
      return;
    }
    stopVoice();
    setSubmitting(true);
    setError('');
    try {
      const answeredFollowUps = (aiResult?.follow_up_questions || [])
        .map((q) => ({
          question: q.question,
          answer: String(followUpAnswers[q.id] || '').trim(),
        }))
        .filter((qa) => qa.answer);

      const aiPayload = aiResult ? {
        summary: aiResult.summary,
        affected_area: aiResult.affected_area,
        suggested_severity: aiResult.suggested_severity,
        expected: aiResult.expected,
        actual: aiResult.actual,
        repro_steps: aiResult.repro_steps,
        acceptance_criteria: aiResult.acceptance_criteria,
        follow_up_answers: answeredFollowUps,
      } : undefined;

      const finalTitle = (editableTitle || aiResult?.title || '').trim()
        || deriveTitle(text || (category === 'feature' ? `Feature idea on ${pathname}` : `Screenshot report on ${pathname}`));

      const data = await submitBugReport({
        kind: 'manual',
        category,
        severity,
        title: finalTitle,
        description: text,
        ...(expected.trim() ? { expected: expected.trim() } : {}),
        ...(tags.length ? { tags } : {}),
        ...(elementTarget ? { element_target: elementTarget } : {}),
        ...(aiPayload ? { ai_enrichment: aiPayload } : {}),
        route: pathname,
        ...(screenshot ? { screenshot } : {}),
      });
      setResult(data);
    } catch (err) {
      setError(err?.message || 'Could not submit right now.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!showWidget) return null;

  const recentErrorCount = getRecentClientErrors().length;
  const breadcrumbCount = getRecentBreadcrumbs().length;
  const networkCount = getRecentNetworkEvents().length;
  const pageCtx = capturePageContext();
  const isFeature = category === 'feature';
  const priorityOptions = isFeature ? FEATURE_PRIORITY : URGENCY;
  const chipOptions = isFeature ? FEATURE_CHIPS : BUG_CHIPS;

  return (
    <>
      {pickingElement && (
        <>
          <div
            ref={shieldRef}
            className="um-bug-picker-shield"
            onPointerMove={handlePickerMove}
            onPointerDown={handlePickerDown}
            onPointerUp={handlePickerUp}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          />
          <div className="um-bug-picker-bar" role="status">
            <Crosshair size={14} aria-hidden="true" />
            <span>Click any element on the page to pinpoint it (Esc to cancel)</span>
            <button
              type="button"
              onClick={() => {
                setPickingElement(false);
                setHoverRect(null);
                setOpen(true);
              }}
            >
              Cancel
            </button>
          </div>
          {hoverRect && (
            <div
              className="um-bug-picker-box"
              style={{
                top: `${hoverRect.top}px`,
                left: `${hoverRect.left}px`,
                width: `${hoverRect.width}px`,
                height: `${hoverRect.height}px`,
              }}
            >
              {hoverRect.label && <span className="um-bug-picker-tag">{hoverRect.label}</span>}
            </div>
          )}
        </>
      )}

      {!pickingElement && (
        <button
          ref={triggerRef}
          type="button"
          className="um-bug-fab"
          onClick={openWidget}
          disabled={capturing}
          title="Report a bug or request a feature (Alt+Shift+B)"
          aria-label="Report a bug or request a feature"
        >
          <Bug size={15} aria-hidden="true" />
          <span>{capturing ? 'Capturing…' : 'Bug / Feature'}</span>
        </button>
      )}

      {open && (
        <div
          className="um-bug-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={isFeature ? 'Request a feature' : 'Report a bug'}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeWidget();
          }}
        >
          <div className="um-bug-panel" ref={panelRef} tabIndex={-1} onPaste={handlePaste}>
            <div className="um-bug-head">
              <strong>
                {isFeature ? <Sparkles size={15} aria-hidden="true" /> : <Bug size={15} aria-hidden="true" />}
                {isFeature ? 'Request a feature' : 'Report a bug'}
              </strong>
              <button type="button" className="um-bug-close" onClick={closeWidget} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <div className="um-bug-tabs" role="tablist" aria-label="Feedback tabs">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'report'}
                className={tab === 'report' ? 'active' : ''}
                onClick={() => setTab('report')}
              >
                New
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'mine'}
                className={tab === 'mine' ? 'active' : ''}
                onClick={() => {
                  setTab('mine');
                  loadReports();
                }}
              >
                My reports{reports.length ? ` (${reports.length})` : ''}
              </button>
            </div>

            {tab === 'mine' ? (
              <div className="um-bug-list-wrap">
                <div className="um-bug-list-head">
                  <span>Your recent submissions</span>
                  <button type="button" className="um-bug-icon-btn" onClick={loadReports} disabled={loadingReports} title="Refresh">
                    <RefreshCw size={13} />
                  </button>
                </div>
                {loadingReports && <div className="um-bug-empty">Loading your reports…</div>}
                {!loadingReports && reportsError && <div className="um-bug-error">{reportsError}</div>}
                {!loadingReports && !reportsError && reports.length === 0 && (
                  <div className="um-bug-empty">No reports yet. Submit a bug or feature idea and track its status right here.</div>
                )}
                {!loadingReports && reports.length > 0 && (
                  <ul className="um-bug-list">
                    {reports.map((item) => {
                      const badge = friendlyStatus(item);
                      return (
                        <li key={item.id} className="um-bug-item">
                          <div className="um-bug-item-top">
                            <span className="um-bug-item-title">{item.title}</span>
                            <span className="um-bug-item-pills">
                              {item.category === 'feature' && <span className="um-bug-pill feature">Feature</span>}
                              <span className={`um-bug-pill ${badge.tone}`}>{badge.label}</span>
                            </span>
                          </div>
                          <div className="um-bug-item-meta">
                            <span>{item.route}</span>
                            <span>{relativeTime(item.created_at)}</span>
                            {item.linear_issue_url && (
                              <a href={item.linear_issue_url} target="_blank" rel="noreferrer">
                                {item.linear_issue_identifier || 'Linear'}
                              </a>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : result ? (
              <div className="um-bug-done">
                <CheckCircle2 size={24} className="um-bug-done-icon" />
                <strong>{isFeature ? 'Got it — Devin is on your idea' : 'Got it — Devin is on it'}</strong>
                <p>
                  {result.linear_issue_identifier ? `${result.linear_issue_identifier} filed` : 'Saved'}
                  {result.devin_triggered ? ' · Devin will build & test it on staging.' : ' · Logged for triage.'}
                </p>
                <div className="um-bug-done-links">
                  {result.linear_issue_url && (
                    <a href={result.linear_issue_url} target="_blank" rel="noreferrer">
                      View in Linear ({result.linear_issue_identifier || 'Issue'})
                    </a>
                  )}
                  <button
                    type="button"
                    className="um-bug-link-btn"
                    onClick={() => {
                      setTab('mine');
                      loadReports();
                    }}
                  >
                    Track in My reports
                  </button>
                </div>
                <div className="um-bug-actions">
                  <button type="button" className="um-bug-btn" onClick={resetForm}>
                    Submit another
                  </button>
                  <button type="button" className="um-bug-btn primary" onClick={closeWidget}>
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form className="um-bug-form" onSubmit={submitFinal}>
                <div className="um-bug-mode-switch" role="group" aria-label="Submission type">
                  <button
                    type="button"
                    className={`um-bug-mode-btn ${!isFeature ? 'active' : ''}`}
                    aria-pressed={!isFeature}
                    onClick={() => selectCategory('bug')}
                  >
                    <Bug size={13} aria-hidden="true" />
                    Report a bug
                  </button>
                  <button
                    type="button"
                    className={`um-bug-mode-btn ${isFeature ? 'active' : ''}`}
                    aria-pressed={isFeature}
                    onClick={() => selectCategory('feature')}
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    Request a feature
                  </button>
                </div>

                <div className="um-bug-chips" role="group" aria-label="Quick context tags">
                  {chipOptions.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className={`um-bug-chip ${tags.includes(chip) ? 'active' : ''}`}
                      aria-pressed={tags.includes(chip)}
                      onClick={() => toggleTag(chip)}
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                <div className="um-bug-field">
                  <div className="um-bug-label-row">
                    <label htmlFor="um-bug-note">
                      {isFeature ? 'What would you like Unite to do?' : 'What went wrong?'}
                    </label>
                    {voiceSupported && (
                      <button
                        type="button"
                        className={`um-bug-mic ${recordingVoice ? 'active' : ''}`}
                        onClick={toggleVoice}
                        disabled={transcribing}
                        title={recordingVoice ? 'Stop recording and transcribe' : 'Record a voice memo and transcribe it'}
                      >
                        {recordingVoice ? <MicOff size={13} /> : <Mic size={13} />}
                        {recordingVoice
                          ? `Stop (${Math.floor(recordingSec / 60)}:${String(recordingSec % 60).padStart(2, '0')})`
                          : (transcribing ? 'Transcribing…' : 'Voice memo')}
                      </button>
                    )}
                  </div>
                  <textarea
                    id="um-bug-note"
                    ref={noteRef}
                    rows={3}
                    value={note}
                    onChange={(event) => {
                      invalidateAi();
                      setNote(event.target.value);
                    }}
                    placeholder={isFeature
                      ? 'Plain English or record a voice memo — e.g. "Add a CSV export button on the Orders table"'
                      : 'Describe it or record a voice memo — paste a screenshot anytime (Ctrl/Cmd+V)'}
                    maxLength={2500}
                  />
                  {(voiceUrl || voiceNotice) && (
                    <div className="um-bug-voice-box">
                      {voiceUrl && (
                        <div className="um-bug-voice-row">
                          <audio controls src={voiceUrl} className="um-bug-audio" />
                          <button type="button" className="um-bug-icon-btn" onClick={clearVoiceUrl} title="Remove voice memo" aria-label="Remove voice memo">
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )}
                      {voiceNotice && <span className="um-bug-voice-status">{voiceNotice}</span>}
                    </div>
                  )}
                </div>

                <div className="um-bug-field">
                  <input
                    id="um-bug-expected"
                    type="text"
                    value={expected}
                    onChange={(event) => {
                      invalidateAi();
                      setExpected(event.target.value);
                    }}
                    placeholder={isFeature
                      ? 'Optional: who needs this or how will it help?'
                      : 'Optional: what did you expect to happen instead?'}
                    maxLength={500}
                    aria-label={isFeature ? 'Expected benefit' : 'Expected behavior'}
                  />
                </div>

                <div className="um-bug-urgency" role="radiogroup" aria-label={isFeature ? 'How soon do you need it?' : 'How urgent is this?'}>
                  {priorityOptions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={severity === item.id}
                      className={`um-bug-urg-btn ${severity === item.id ? 'active' : ''} ${item.id.toLowerCase()}`}
                      onClick={() => setSeverity(item.id)}
                    >
                      <strong>{item.label}</strong>
                      <span>{item.hint}</span>
                    </button>
                  ))}
                </div>

                <div className="um-bug-shot">
                  <div className="um-bug-shot-head">
                    <span>Screenshot &amp; element</span>
                    <div className="um-bug-shot-tools">
                      <button type="button" onClick={startElementPicker} title="Click an element on the page to pinpoint it">
                        <Crosshair size={12} /> Point at it
                      </button>
                      {screenshot && (
                        <button
                          type="button"
                          className={annotating ? 'active-tool' : ''}
                          onClick={() => setAnnotating((v) => !v)}
                          title="Draw red highlight on screenshot"
                        >
                          <Pencil size={12} /> {annotating ? 'Done drawing' : 'Draw'}
                        </button>
                      )}
                      {annotating && rawScreenshot && (
                        <button type="button" onClick={clearAnnotations} title="Clear drawings">
                          <RotateCcw size={12} /> Clear
                        </button>
                      )}
                      <button type="button" onClick={handleRetake} title="Retake page screenshot">
                        <Camera size={12} /> Retake
                      </button>
                      <button type="button" onClick={() => fileInputRef.current?.click()} title="Attach an image">
                        <ImagePlus size={12} /> Attach
                      </button>
                      {screenshot && (
                        <button
                          type="button"
                          onClick={() => {
                            setScreenshot('');
                            setRawScreenshot('');
                            setAnnotating(false);
                          }}
                          title="Remove screenshot"
                          aria-label="Remove screenshot"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    onChange={handleFileChange}
                  />
                  {elementTarget && (
                    <div className="um-bug-pinned">
                      <Crosshair size={12} aria-hidden="true" />
                      <span>
                        Pinned: <code>{elementTarget.selector}</code>
                        {elementTarget.text ? ` “${elementTarget.text.slice(0, 42)}”` : ''}
                      </span>
                      <button type="button" onClick={() => setElementTarget(null)} aria-label="Clear pinned element">
                        <X size={12} />
                      </button>
                    </div>
                  )}
                  {screenshot ? (
                    annotating ? (
                      <div className="um-bug-canvas-wrap">
                        <canvas
                          ref={canvasRef}
                          className="um-bug-canvas"
                          onPointerDown={onCanvasPointerDown}
                          onPointerMove={onCanvasPointerMove}
                          onPointerUp={onCanvasPointerUp}
                          onPointerLeave={onCanvasPointerUp}
                        />
                        <span className="um-bug-canvas-hint">Draw with mouse or finger to circle the issue</span>
                      </div>
                    ) : (
                      <img src={screenshot} alt="Captured screen preview" className="um-bug-shot-img" />
                    )
                  ) : (
                    <div className="um-bug-shot-empty">Paste a screenshot (Ctrl/Cmd+V), click Point at it, or Attach.</div>
                  )}
                </div>

                {similarReports.length > 0 && (
                  <div className="um-bug-dups" role="status">
                    <div className="um-bug-dups-head">
                      <AlertTriangle size={13} aria-hidden="true" />
                      <strong>Similar open report{similarReports.length > 1 ? 's' : ''}</strong>
                    </div>
                    <ul>
                      {similarReports.map((item) => (
                        <li key={item.id}>
                          <span>{item.title}</span>
                          {item.linear_issue_url && (
                            <a href={item.linear_issue_url} target="_blank" rel="noreferrer">
                              {item.linear_issue_identifier || 'View'}
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {aiResult && (
                  <div className="um-bug-ai-card">
                    <div className="um-bug-ai-head">
                      <strong><Wand2 size={13} aria-hidden="true" /> AI-structured spec for Devin</strong>
                      {aiResult.affected_area && <span className="um-bug-ai-area">{aiResult.affected_area}</span>}
                    </div>
                    <div className="um-bug-field">
                      <label htmlFor="um-bug-ai-title">Title (editable)</label>
                      <input
                        id="um-bug-ai-title"
                        type="text"
                        value={editableTitle}
                        onChange={(event) => setEditableTitle(event.target.value)}
                        maxLength={140}
                      />
                    </div>
                    {aiResult.summary && <p className="um-bug-ai-summary">{aiResult.summary}</p>}
                    {aiResult.suggested_severity && aiResult.suggested_severity !== severity && (
                      <div className="um-bug-ai-sev">
                        <span>AI suggests <strong>{aiResult.suggested_severity}</strong></span>
                        <button type="button" onClick={() => setSeverity(aiResult.suggested_severity)}>
                          Apply {aiResult.suggested_severity}
                        </button>
                      </div>
                    )}
                    {aiResult.repro_steps?.length > 0 && (
                      <div className="um-bug-ai-list">
                        <span>Repro steps</span>
                        <ol>
                          {aiResult.repro_steps.map((step, i) => <li key={i}>{step}</li>)}
                        </ol>
                      </div>
                    )}
                    {aiResult.acceptance_criteria?.length > 0 && (
                      <div className="um-bug-ai-list">
                        <span>Acceptance criteria</span>
                        <ul>
                          {aiResult.acceptance_criteria.map((item, i) => <li key={i}>{item}</li>)}
                        </ul>
                      </div>
                    )}
                    {aiResult.follow_up_questions?.length > 0 && (
                      <div className="um-bug-followups">
                        <span>Quick optional clarify (tap or skip)</span>
                        {aiResult.follow_up_questions.map((q) => (
                          <div key={q.id} className="um-bug-fq">
                            <p>{q.question}</p>
                            {q.quick_options?.length > 0 && (
                              <div className="um-bug-fq-opts">
                                {q.quick_options.map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    className={followUpAnswers[q.id] === opt ? 'active' : ''}
                                    onClick={() => setFollowUpAnswers((prev) => ({
                                      ...prev,
                                      [q.id]: prev[q.id] === opt ? '' : opt,
                                    }))}
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            )}
                            <input
                              type="text"
                              value={followUpAnswers[q.id] || ''}
                              onChange={(event) => setFollowUpAnswers((prev) => ({ ...prev, [q.id]: event.target.value }))}
                              placeholder="Or type a short answer…"
                              maxLength={240}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="um-bug-context">
                  <span>Auto-attached:</span>
                  <span>{pathname}</span>
                  {pageCtx.entity_ref && <span>· {pageCtx.entity_ref}</span>}
                  <span>· {breadcrumbCount} click{breadcrumbCount === 1 ? '' : 's'}</span>
                  <span>· {networkCount} API call{networkCount === 1 ? '' : 's'}</span>
                  {recentErrorCount > 0 && (
                    <span>· {recentErrorCount} error{recentErrorCount === 1 ? '' : 's'}</span>
                  )}
                </div>

                {error && <div className="um-bug-error">{error}</div>}

                <div className="um-bug-actions">
                  {!aiResult ? (
                    <>
                      <button
                        type="button"
                        className="um-bug-btn"
                        onClick={handleEnrich}
                        disabled={enriching || submitting || recordingVoice || transcribing}
                      >
                        <Wand2 size={13} aria-hidden="true" />
                        {enriching ? 'Analyzing…' : 'Polish with AI'}
                      </button>
                      <button type="submit" className="um-bug-btn primary" disabled={submitting || enriching || recordingVoice || transcribing}>
                        {submitting ? 'Sending…' : (isFeature ? 'Send feature' : 'Send bug')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="um-bug-btn" onClick={handleEnrich} disabled={enriching || submitting || recordingVoice || transcribing}>
                        {enriching ? 'Refreshing…' : 'Re-analyze'}
                      </button>
                      <button type="submit" className="um-bug-btn primary" disabled={submitting || enriching || recordingVoice || transcribing}>
                        {submitting ? 'Sending…' : 'Send to Devin'}
                      </button>
                    </>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
