import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  MessageCircle,
  Share2,
  AlertCircle,
} from 'lucide-react';
import { GlobalSettings } from '../hooks/useSettings';
import { cn } from '../lib/utils';

interface SocialSharePreviewCardProps {
  settings: GlobalSettings;
  onChange: (patch: Partial<GlobalSettings>) => void;
}

type PreviewPlatform = 'canvas' | 'whatsapp' | 'social' | 'slack';

const OG_WIDTH = 1200;
const OG_HEIGHT = 630;
const SAFE_MARGIN_X = 120;
const SAFE_MARGIN_Y = 90;
const DEFAULT_SITE_URL = 'https://mtaniw.github.io/jambomcc/';
const DEFAULT_TITLE = 'Jambo MCC Management System';
const DEFAULT_SUBTITLE = 'Jambo Food Products Limited · Milk Collection Centers';
const DEFAULT_DESCRIPTION =
  'Track daily milk intake, tanker quality assurance, cooling logs, and farmer payouts across Jambo Food Products Milk Collection Centers in Tanzania.';

function normalizeSiteUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return DEFAULT_SITE_URL;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withScheme.endsWith('/') ? withScheme : `${withScheme}/`;
}

function getHostname(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '');
  } catch {
    return 'mtaniw.github.io';
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const remaining = words.slice(i).join(' ');
        current = remaining;
        break;
      }
    }
  }
  lines.push(current);
  return lines.slice(0, maxLines);
}

function loadImage(src: string, crossOrigin?: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) {
      img.crossOrigin = crossOrigin;
      img.referrerPolicy = 'no-referrer';
    } else if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.referrerPolicy = 'no-referrer';
    }
    img.onload = async () => {
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // Some mobile browsers reject decode() on SVG data URIs even though onload succeeded
        }
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

function withCorsBust(url: string): string {
  if (!url || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('./')) {
    return url;
  }
  try {
    const parsed = new URL(url, window.location.href);
    parsed.searchParams.set('og_cb', '1');
    return parsed.toString();
  } catch {
    return url;
  }
}

function getLogoCandidates(settings: GlobalSettings, isRed: boolean): string[] {
  const ordered = isRed
    ? [settings.logoWhite, settings.logoUrl, settings.logoRed]
    : [settings.logoRed, settings.logoUrl, settings.logoWhite];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ordered) {
    const trimmed = (item || '').trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCrestFallback(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isRed: boolean
) {
  const size = 124;
  const x = cx - size / 2;
  const y = cy - size / 2;

  ctx.save();
  drawRoundedRect(ctx, x, y, size, size, 26);
  ctx.fillStyle = isRed ? 'rgba(255,255,255,0.12)' : '#C0171A';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#F4B400';
  ctx.stroke();

  ctx.font = '800 72px "Century Gothic", Montserrat, Arial, sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('J', cx, cy + 4);
  ctx.restore();
}

export function SocialSharePreviewCard({
  settings,
  onChange,
}: SocialSharePreviewCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [previewPlatform, setPreviewPlatform] = useState<PreviewPlatform>('canvas');
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string>('');
  const [logoCorsFallback, setLogoCorsFallback] = useState(false);
  const [usingFallbackCrest, setUsingFallbackCrest] = useState(false);
  const [copiedTags, setCopiedTags] = useState(false);
  const [downloadedNotice, setDownloadedNotice] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const [overlayLogoFailed, setOverlayLogoFailed] = useState(false);

  const theme: 'red' | 'white' = settings.ogTheme === 'white' ? 'white' : 'red';
  const isRed = theme === 'red';
  const title = (settings.ogTitle ?? '').trim() || DEFAULT_TITLE;
  const subtitle = (settings.ogSubtitle ?? '').trim() || DEFAULT_SUBTITLE;
  const description = (settings.ogDescription ?? '').trim() || DEFAULT_DESCRIPTION;
  const siteUrl = normalizeSiteUrl(settings.ogSiteUrl);
  const imageUrl = `${siteUrl}og-image.png`;
  const hostname = getHostname(siteUrl);

  const logoCandidates = useMemo(
    () => getLogoCandidates(settings, isRed),
    [settings.logoWhite, settings.logoRed, settings.logoUrl, isRed]
  );
  const primaryLogoSrc = logoCandidates[0] || '';
  const slackLogoSrc = settings.logoRed || settings.logoUrl || settings.logoWhite || '';
  const hasUploadedLogo = Boolean(settings.logoWhite || settings.logoRed || settings.logoUrl);

  const metaSnippet = useMemo(() => {
    const safeTitle = title.replace(/"/g, '&quot;');
    const safeDesc = description.replace(/"/g, '&quot;');
    const safeAlt = `${title} — ${subtitle}`.replace(/"/g, '&quot;');
    return [
      `<title>${safeTitle}</title>`,
      `<meta name="description" content="${safeDesc}" />`,
      `<link rel="canonical" href="${siteUrl}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:url" content="${siteUrl}" />`,
      `<meta property="og:site_name" content="${(settings.companyName || 'Jambo Food Products Limited').replace(/"/g, '&quot;')}" />`,
      `<meta property="og:title" content="${safeTitle}" />`,
      `<meta property="og:description" content="${safeDesc}" />`,
      `<meta property="og:image" content="${imageUrl}" />`,
      `<meta property="og:image:secure_url" content="${imageUrl}" />`,
      `<meta property="og:image:type" content="image/png" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:alt" content="${safeAlt}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${safeTitle}" />`,
      `<meta name="twitter:description" content="${safeDesc}" />`,
      `<meta name="twitter:image" content="${imageUrl}" />`,
    ].join('\n');
  }, [description, imageUrl, settings.companyName, siteUrl, subtitle, title]);

  useEffect(() => {
    let cancelled = false;

    const renderCard = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      setIsRendering(true);
      setLogoCorsFallback(false);
      setUsingFallbackCrest(false);

      canvas.width = OG_WIDTH;
      canvas.height = OG_HEIGHT;

      // 1. Background
      if (isRed) {
        const grad = ctx.createLinearGradient(0, 0, OG_WIDTH, OG_HEIGHT);
        grad.addColorStop(0, '#98000b');
        grad.addColorStop(0.5, '#C0171A');
        grad.addColorStop(1, '#840009');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, OG_WIDTH, OG_HEIGHT);

        try {
          const backdrop = await loadImage('./og-backdrop.jpg');
          if (!cancelled) {
            const scale = Math.max(OG_WIDTH / backdrop.width, OG_HEIGHT / backdrop.height);
            const drawW = backdrop.width * scale;
            const drawH = backdrop.height * scale;
            ctx.drawImage(
              backdrop,
              (OG_WIDTH - drawW) / 2,
              (OG_HEIGHT - drawH) / 2,
              drawW,
              drawH
            );
          }
        } catch {
          // Keep CSS/canvas crimson gradient fallback
        }
      } else {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, OG_WIDTH, OG_HEIGHT);

        // Subtle soft radial halo
        const halo = ctx.createRadialGradient(
          OG_WIDTH / 2,
          OG_HEIGHT / 2,
          40,
          OG_WIDTH / 2,
          OG_HEIGHT / 2,
          560
        );
        halo.addColorStop(0, 'rgba(192, 23, 26, 0.04)');
        halo.addColorStop(1, 'rgba(192, 23, 26, 0)');
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, OG_WIDTH, OG_HEIGHT);

        // Clean top/bottom brand frame bars
        ctx.fillStyle = '#C0171A';
        ctx.fillRect(0, 0, OG_WIDTH, 14);
        ctx.fillRect(0, OG_HEIGHT - 14, OG_WIDTH, 14);

        ctx.fillStyle = '#F4B400';
        ctx.fillRect(0, 14, OG_WIDTH, 4);
        ctx.fillRect(0, OG_HEIGHT - 18, OG_WIDTH, 4);

        // Inner hairline frame
        ctx.strokeStyle = 'rgba(192, 23, 26, 0.14)';
        ctx.lineWidth = 2;
        drawRoundedRect(ctx, 46, 46, OG_WIDTH - 92, OG_HEIGHT - 92, 20);
        ctx.stroke();
      }

      if (cancelled) return;

      // 2. Centered logo (try all configured Admin logo candidates; bypass mobile Safari non-CORS cache)
      const cx = OG_WIDTH / 2;
      const logoCenterY = 188;
      let drewLogo = false;
      let hadCorsFailure = false;

      setOverlayLogoFailed(false);

      for (const candidate of logoCandidates) {
        if (cancelled) return;
        const isInline = candidate.startsWith('data:') || candidate.startsWith('blob:');
        const attempts = isInline
          ? [{ src: candidate, crossOrigin: undefined }]
          : [
              { src: candidate, crossOrigin: 'anonymous' as const },
              { src: withCorsBust(candidate), crossOrigin: 'anonymous' as const },
            ];

        for (const attempt of attempts) {
          try {
            const logoImg = await loadImage(attempt.src, attempt.crossOrigin);
            if (!cancelled && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
              const maxLogoW = 420;
              const maxLogoH = 160;
              const scale = Math.min(
                maxLogoW / logoImg.naturalWidth,
                maxLogoH / logoImg.naturalHeight
              );
              const drawW = logoImg.naturalWidth * scale;
              const drawH = logoImg.naturalHeight * scale;
              ctx.drawImage(
                logoImg,
                cx - drawW / 2,
                logoCenterY - drawH / 2,
                drawW,
                drawH
              );
              drewLogo = true;
              break;
            }
          } catch {
            if (!isInline) hadCorsFailure = true;
          }
        }
        if (drewLogo) break;
      }

      if (!drewLogo) {
        if (hadCorsFailure && primaryLogoSrc) {
          // Leave clean space for the live <img> logo overlay so mobile/web always show the real configured logo
          if (!cancelled) {
            setLogoCorsFallback(true);
            setUsingFallbackCrest(false);
          }
        } else {
          drawCrestFallback(ctx, cx, logoCenterY, isRed);
          if (!cancelled) setUsingFallbackCrest(true);
        }
      }

      // 3. Gold accent bar
      ctx.save();
      drawRoundedRect(ctx, cx - 44, 290, 88, 5, 3);
      ctx.fillStyle = '#F4B400';
      ctx.fill();
      ctx.restore();

      // 4. Centered headline (wrapped neatly inside crop-safe width)
      const safeTextWidth = OG_WIDTH - SAFE_MARGIN_X * 2 - 40;
      const titleFontSize = title.length > 34 ? 46 : title.length > 26 ? 52 : 58;
      ctx.font = `800 ${titleFontSize}px "Century Gothic", Montserrat, Arial, sans-serif`;
      ctx.fillStyle = isRed ? '#FFFFFF' : '#171717';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const titleLines = wrapTextLines(ctx, title, safeTextWidth, 2);
      const lineHeight = titleFontSize * 1.18;
      const titleStartY = titleLines.length === 1 ? 356 : 344;
      titleLines.forEach((line, idx) => {
        ctx.fillText(line, cx, titleStartY + idx * lineHeight);
      });

      // 5. Centered subtitle
      const subtitleY =
        titleLines.length === 1 ? 426 : titleStartY + lineHeight + 56;
      ctx.font = '600 24px "Century Gothic", Montserrat, Arial, sans-serif';
      ctx.fillStyle = isRed ? 'rgba(255, 244, 214, 0.92)' : '#525252';
      const subLines = wrapTextLines(ctx, subtitle, safeTextWidth, 1);
      ctx.fillText(subLines[0], cx, Math.min(subtitleY, OG_HEIGHT - SAFE_MARGIN_Y - 18));

      // Export snapshot for platform mockups & PNG download
      try {
        const url = canvas.toDataURL('image/png');
        if (!cancelled) setPreviewDataUrl(url);
      } catch {
        if (!cancelled) {
          setLogoCorsFallback(true);
          setPreviewDataUrl('./og-image.png');
        }
      } finally {
        if (!cancelled) setIsRendering(false);
      }
    };

    void renderCard();

    return () => {
      cancelled = true;
    };
  }, [logoCandidates, primaryLogoSrc, isRed, subtitle, title]);

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = 'og-image.png';
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setDownloadedNotice(true);
      window.setTimeout(() => setDownloadedNotice(false), 3000);
    } catch {
      setLogoCorsFallback(true);
    }
  };

  const handleCopyTags = async () => {
    try {
      await navigator.clipboard.writeText(metaSnippet);
      setCopiedTags(true);
      window.setTimeout(() => setCopiedTags(false), 2500);
    } catch {
      // Clipboard blocked in restricted contexts; fall back to selection textarea
      const area = document.createElement('textarea');
      area.value = metaSnippet;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        setCopiedTags(true);
        window.setTimeout(() => setCopiedTags(false), 2500);
      } catch {
        // Ignore clipboard failure
      }
      document.body.removeChild(area);
    }
  };

  const descLen = description.length;
  const titleLen = title.length;

  return (
    <div className="pt-6 border-t border-primary/15 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2">
          <Share2 size={16} className="text-primary shrink-0" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">
            Social Share Image &amp; Link Preview (1200 × 630)
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ogTheme: 'red' })}
            className={cn(
              'px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer',
              isRed
                ? 'bg-primary text-white border-primary shadow-sm'
                : 'bg-white text-on-surface-variant border-neutral-200 hover:border-primary/40'
            )}
          >
            Red Card · White Logo
          </button>
          <button
            type="button"
            onClick={() => onChange({ ogTheme: 'white' })}
            className={cn(
              'px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer',
              !isRed
                ? 'bg-neutral-900 text-white border-neutral-900 shadow-sm'
                : 'bg-white text-on-surface-variant border-neutral-200 hover:border-primary/40'
            )}
          >
            White Card · Red Logo
          </button>
        </div>
      </div>

      {/* Platform Switcher & Safe-Zone Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 border border-neutral-200/80">
          {(
            [
              { id: 'canvas', label: '1200×630 Canvas', icon: ImageIcon },
              { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
              { id: 'social', label: 'Facebook / LinkedIn', icon: Share2 },
              { id: 'slack', label: 'Slack', icon: Share2 },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setPreviewPlatform(id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-bold transition-all cursor-pointer',
                previewPlatform === id
                  ? 'bg-white text-primary shadow-sm'
                  : 'text-on-surface-variant hover:text-on-surface'
              )}
            >
              <Icon size={12} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {previewPlatform === 'canvas' && (
          <button
            type="button"
            onClick={() => setShowSafeZone((prev) => !prev)}
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer',
              showSafeZone
                ? 'bg-amber-50 text-amber-800 border-amber-300'
                : 'bg-white text-on-surface-variant border-neutral-200 hover:border-primary/35'
            )}
          >
            {showSafeZone ? <EyeOff size={12} /> : <Eye size={12} />}
            <span>{showSafeZone ? 'Hide Safe Zone' : 'Show Safe Zone'}</span>
          </button>
        )}
      </div>

      {/* Live Preview Stage */}
      <div className="rounded-xl border border-primary/15 bg-neutral-50 p-3 sm:p-4">
        {/* Always-mounted offscreen/visible canvas used for rendering & PNG export */}
        <div className={cn('relative w-full overflow-hidden rounded-lg shadow-sm', previewPlatform !== 'canvas' && 'hidden')}>
          <canvas
            ref={canvasRef}
            width={OG_WIDTH}
            height={OG_HEIGHT}
            className="w-full h-auto block aspect-[1200/630]"
          />
          {logoCorsFallback && primaryLogoSrc && !overlayLogoFailed && (
            <div className="pointer-events-none absolute inset-x-[32.5%] top-[17.1%] h-[25.4%] flex items-center justify-center">
              <img
                src={primaryLogoSrc}
                alt={settings.companyName || title}
                referrerPolicy="no-referrer"
                onError={() => setOverlayLogoFailed(true)}
                className="max-h-full max-w-full w-auto h-auto object-contain"
              />
            </div>
          )}
          {showSafeZone && (
            <div className="pointer-events-none absolute inset-[14.28%_10%] border-2 border-dashed border-[#F4B400] rounded-md flex items-start justify-end p-1.5">
              <span className="bg-black/70 text-[#F4B400] text-[10px] font-bold px-1.5 py-0.5 rounded">
                Crop-Safe Zone
              </span>
            </div>
          )}
          {isRendering && (
            <div className="absolute inset-0 bg-black/10 pointer-events-none" />
          )}
        </div>

        {/* WhatsApp Preview */}
        {previewPlatform === 'whatsapp' && (
          <div className="mx-auto max-w-sm rounded-xl bg-[#EFEAE2] p-3 border border-neutral-200">
            <div className="ml-auto max-w-[300px] rounded-xl rounded-tr-sm bg-[#D9FDD3] p-1.5 shadow-sm">
              <div className="overflow-hidden rounded-lg bg-white/95 border border-black/5">
                <div className="relative w-full aspect-[1200/630] overflow-hidden">
                  <img
                    src={previewDataUrl || './og-image.png'}
                    alt={title}
                    className="w-full h-full object-cover block"
                    referrerPolicy="no-referrer"
                  />
                  {logoCorsFallback && primaryLogoSrc && !overlayLogoFailed && (
                  <div className="pointer-events-none absolute inset-x-[32.5%] top-[17.1%] h-[25.4%] flex items-center justify-center">
                    <img
                      src={primaryLogoSrc}
                      alt={settings.companyName || title}
                      referrerPolicy="no-referrer"
                      onError={() => setOverlayLogoFailed(true)}
                      className="max-h-full max-w-full w-auto h-auto object-contain"
                    />
                  </div>
                  )}
                </div>
                <div className="p-2.5 space-y-0.5">
                  <p className="text-[12px] font-bold text-[#111B21] leading-snug line-clamp-2">
                    {title}
                  </p>
                  <p className="text-[11px] text-[#54656F] leading-snug line-clamp-2">
                    {description}
                  </p>
                  <p className="text-[10px] text-[#667781] pt-0.5 truncate">{hostname}</p>
                </div>
              </div>
              <div className="px-1.5 pt-1 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#027EB5] underline truncate">
                  {siteUrl}
                </span>
                <span className="text-[10px] text-[#667781] shrink-0">09:42</span>
              </div>
            </div>
          </div>
        )}

        {/* Facebook / LinkedIn Preview */}
        {previewPlatform === 'social' && (
          <div className="mx-auto max-w-lg overflow-hidden rounded-lg border border-neutral-300 bg-white shadow-sm">
            <div className="relative w-full aspect-[1200/630] overflow-hidden border-b border-neutral-200">
              <img
                src={previewDataUrl || './og-image.png'}
                alt={title}
                className="w-full h-full object-cover block"
                referrerPolicy="no-referrer"
              />
              {logoCorsFallback && primaryLogoSrc && !overlayLogoFailed && (
                <div className="pointer-events-none absolute inset-x-[32.5%] top-[17.1%] h-[25.4%] flex items-center justify-center">
                  <img
                    src={primaryLogoSrc}
                    alt={settings.companyName || title}
                    referrerPolicy="no-referrer"
                    onError={() => setOverlayLogoFailed(true)}
                    className="max-h-full max-w-full w-auto h-auto object-contain"
                  />
                </div>
              )}
            </div>
            <div className="bg-[#F2F3F5] px-3.5 py-2.5 space-y-0.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                {hostname}
              </p>
              <p className="text-sm font-bold text-neutral-900 leading-snug line-clamp-1">
                {title}
              </p>
              <p className="text-xs text-neutral-600 leading-snug line-clamp-2">
                {description}
              </p>
            </div>
          </div>
        )}

        {/* Slack Preview */}
        {previewPlatform === 'slack' && (
          <div className="mx-auto max-w-lg rounded-lg border border-neutral-200 bg-white p-3.5 shadow-sm">
            <div className="border-l-4 border-[#C0171A] pl-3 space-y-1.5">
              <div className="flex items-center gap-1.5">
                {slackLogoSrc ? (
                  <img
                    src={slackLogoSrc}
                    alt={settings.companyName || 'Jambo Food Products Limited'}
                    className="h-4 w-auto max-w-[48px] object-contain shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-[#C0171A] text-[9px] font-black text-white shrink-0">
                    J
                  </span>
                )}
                <span className="text-xs font-bold text-neutral-800">
                  {settings.companyName || 'Jambo Food Products Limited'}
                </span>
              </div>
              <p className="text-sm font-bold text-[#1264A3] leading-snug">{title}</p>
              <p className="text-xs text-neutral-700 leading-relaxed line-clamp-2">
                {description}
              </p>
              <div className="relative w-full max-w-[380px] aspect-[1200/630] overflow-hidden rounded-md border border-neutral-200 mt-1">
                <img
                  src={previewDataUrl || './og-image.png'}
                  alt={title}
                  className="w-full h-full object-cover block"
                  referrerPolicy="no-referrer"
                />
                {logoCorsFallback && primaryLogoSrc && !overlayLogoFailed && (
                  <div className="pointer-events-none absolute inset-x-[32.5%] top-[17.1%] h-[25.4%] flex items-center justify-center">
                    <img
                      src={primaryLogoSrc}
                      alt={settings.companyName || title}
                      referrerPolicy="no-referrer"
                      onError={() => setOverlayLogoFailed(true)}
                      className="max-h-full max-w-full w-auto h-auto object-contain"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {(logoCorsFallback || (!hasUploadedLogo && usingFallbackCrest)) && (
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900">
            <AlertCircle size={14} className="shrink-0 mt-0.5 text-amber-600" />
            <span>
              {logoCorsFallback
                ? 'Your configured logo is shown live above, but its external URL blocks PNG export. Upload the PNG logo directly in Appearance & Branding above to embed it inside the downloaded 1200×630 og-image.png.'
                : `No ${isRed ? 'Reverse (White)' : 'Standard (Red)'} logo is uploaded yet, so the fallback crest is shown.`}
            </span>
          </div>
        )}
      </div>

      {/* Editable Share Metadata Fields */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
              Share Title
            </label>
            <span className={cn('text-[10px] font-semibold tabular-nums', titleLen > 60 ? 'text-amber-600' : 'text-on-surface-variant')}>
              {titleLen}/60
            </span>
          </div>
          <input
            type="text"
            value={settings.ogTitle ?? DEFAULT_TITLE}
            onChange={(e) => onChange({ ogTitle: e.target.value })}
            placeholder={DEFAULT_TITLE}
            className="w-full px-3.5 py-2.5 bg-white border border-primary/20 rounded-lg text-xs font-bold"
          />
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-on-surface-variant mb-1">
            Card Subtitle
          </label>
          <input
            type="text"
            value={settings.ogSubtitle ?? DEFAULT_SUBTITLE}
            onChange={(e) => onChange({ ogSubtitle: e.target.value })}
            placeholder={DEFAULT_SUBTITLE}
            className="w-full px-3.5 py-2.5 bg-white border border-primary/20 rounded-lg text-xs font-bold"
          />
        </div>

        <div className="md:col-span-2">
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
              Share Description (WhatsApp, Facebook, LinkedIn, Slack)
            </label>
            <span className={cn('text-[10px] font-semibold tabular-nums', descLen > 160 ? 'text-amber-600' : 'text-on-surface-variant')}>
              {descLen}/160
            </span>
          </div>
          <textarea
            rows={2}
            value={settings.ogDescription ?? DEFAULT_DESCRIPTION}
            onChange={(e) => onChange({ ogDescription: e.target.value })}
            placeholder={DEFAULT_DESCRIPTION}
            className="w-full px-3.5 py-2.5 bg-white border border-primary/20 rounded-lg text-xs font-medium resize-none"
          />
        </div>

        <div className="md:col-span-2">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-on-surface-variant mb-1">
            Live HTTPS Site URL
          </label>
          <input
            type="url"
            value={settings.ogSiteUrl ?? DEFAULT_SITE_URL}
            onChange={(e) => onChange({ ogSiteUrl: e.target.value })}
            placeholder={DEFAULT_SITE_URL}
            className="w-full px-3.5 py-2.5 bg-white border border-primary/20 rounded-lg text-xs font-bold"
          />
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <button
          type="button"
          onClick={handleDownloadPng}
          className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-bold shadow-sm hover:bg-primary-container transition-all cursor-pointer"
        >
          {downloadedNotice ? <Check size={14} /> : <Download size={14} />}
          <span>
            {downloadedNotice
              ? 'Downloaded og-image.png (1200×630)'
              : 'Download og-image.png (1200×630)'}
          </span>
        </button>

        <button
          type="button"
          onClick={handleCopyTags}
          className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-primary/25 text-primary text-xs font-bold hover:bg-primary/5 transition-all cursor-pointer"
        >
          {copiedTags ? <Check size={14} /> : <Copy size={14} />}
          <span>{copiedTags ? 'Meta Tags Copied!' : 'Copy Share Meta Tags'}</span>
        </button>
      </div>

      <p className="text-[11px] text-on-surface-variant leading-relaxed">
        Messaging apps read the published static file at{' '}
        <span className="font-bold text-on-surface break-all">{imageUrl}</span>. After updating
        your uploaded logo, download <span className="font-bold">og-image.png</span> above and
        replace <span className="font-bold">public/og-image.png</span> when deploying.
      </p>
    </div>
  );
}
