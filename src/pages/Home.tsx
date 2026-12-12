import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FlaskConical,
  Globe,
  Headphones,
  Mail,
  MapPin,
  Menu,
  Milk,
  PackageCheck,
  Phone,
  ShieldCheck,
  ThermometerSnowflake,
  Truck,
  X,
} from 'lucide-react';

gsap.registerPlugin(ScrollTrigger);
import {
  addDoc,
  collection,
  getDocs,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../hooks/useAuth';
import {
  DEFAULT_HOMEPAGE_CONTENT,
  DEFAULT_HOMEPAGE_CONTENT_SW,
  DEFAULT_HOMEPAGE_SECTIONS,
  DEFAULT_STAFF_SLIDES,
  DEFAULT_STAFF_SLIDES_SW,
  DairyProductConfig,
  HomepageSectionId,
  PublicMccItem,
  StaffSlideItem,
  StaffStandardIcon,
  getResolvedFooterText,
  usePublicDirectory,
  usePublicStats,
  useSettings,
} from '../hooks/useSettings';
import { Logo } from '../components/Logo';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { CopyActionButton } from '../components/MicroMotions';
import { cn, formatNumber } from '../lib/utils';
import { syncPublicStatsToFirestore } from '../lib/syncPublicStats';
import {
  detectClientEastAfricaLanguage,
  fetchServerLocaleLanguage,
  readSavedLanguage,
  saveLanguagePreference,
  SiteLanguage,
} from '../lib/locale';
import { HOME_TRANSLATIONS } from '../lib/homeTranslations';

import heroDropoffImg from '../assets/images/hero_milk_dropoff_1795078323173.jpg';
import coolingTanksImg from '../assets/images/mcc_cooling_tanks_1795078323678.jpg';
import chillingTempImg from '../assets/images/mcc_chilling_temp_check_1795097823145.jpg';
import tankSanitationImg from '../assets/images/mcc_tank_sanitation_cip_1795097821790.jpg';
import bulkTankerImg from '../assets/images/mcc_bulk_milk_tanker_1795097822727.jpg';
import uhtLineupImg from '../assets/images/uht_milk_lineup_1795078325249.jpg';
import yogurtMtindiImg from '../assets/images/yogurt_mtindi_lineup_1795078323906.jpg';

function toTelHref(phone: string): string {
  return `tel:${(phone || '').replace(/\[0\]/g, '').replace(/\s+/g, '')}`;
}

function resolveProductImage(product: DairyProductConfig): string {
  if (product.imageUrl) return product.imageUrl;
  if (product.category === 'UHT Long-Life Milk') return uhtLineupImg;
  return yogurtMtindiImg;
}

function resolveStaffSlideImage(imageUrl?: string): string {
  switch (imageUrl) {
    case 'preset:cooling-tanks':
    case '':
    case undefined:
      return coolingTanksImg;
    case 'preset:chilling-temp':
      return chillingTempImg;
    case 'preset:tank-sanitation':
      return tankSanitationImg;
    case 'preset:bulk-tanker':
      return bulkTankerImg;
    default:
      return imageUrl;
  }
}

function renderStandardIcon(icon?: StaffStandardIcon, onDark = false) {
  switch (icon) {
    case 'thermometer':
      return (
        <ThermometerSnowflake
          size={18}
          className={onDark ? 'text-[#FF6B74]' : 'text-[#D9232E]'}
          aria-hidden="true"
        />
      );
    case 'flask':
      return (
        <FlaskConical
          size={18}
          className={onDark ? 'text-[#4ADE80]' : 'text-[#1E7E34]'}
          aria-hidden="true"
        />
      );
    case 'truck':
      return (
        <Truck
          size={18}
          className={onDark ? 'text-white' : 'text-[#171717]'}
          aria-hidden="true"
        />
      );
    case 'clock':
      return (
        <Clock
          size={18}
          className={onDark ? 'text-[#F4B400]' : 'text-[#D9232E]'}
          aria-hidden="true"
        />
      );
    case 'check':
      return (
        <CheckCircle2
          size={18}
          className={onDark ? 'text-[#4ADE80]' : 'text-[#1E7E34]'}
          aria-hidden="true"
        />
      );
    default:
      return (
        <ShieldCheck
          size={18}
          className={onDark ? 'text-[#4ADE80]' : 'text-[#1E7E34]'}
          aria-hidden="true"
        />
      );
  }
}

function MediaWithFallback({
  src,
  alt,
  fallbackTitle,
  className,
}: {
  src: string;
  alt: string;
  fallbackTitle: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center bg-white border border-primary/20 text-neutral-700 p-6 text-center',
          className
        )}
      >
        <Milk className="w-8 h-8 text-[#D9232E] mb-2" />
        <p className="text-sm font-bold text-neutral-900">{fallbackTitle}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export default function Home() {
  const { user, effectiveRole } = useAuth();
  const { settings } = useSettings();
  const { directory: publicDirectory, fromDb: directoryFromDb } = usePublicDirectory();
  const { stats: livePublicStats } = usePublicStats();
  const navigate = useNavigate();
  const location = useLocation();

  const urlLangParam = new URLSearchParams(location.search).get('lang');
  const initialLang: SiteLanguage =
    urlLangParam === 'sw' || urlLangParam === 'en'
      ? urlLangParam
      : detectClientEastAfricaLanguage();

  const [lang, setLang] = useState<SiteLanguage>(initialLang);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mccs, setMccs] = useState<PublicMccItem[]>(publicDirectory);
  const [selectedRegion, setSelectedRegion] = useState<string>('All Regions');
  const [districtFilter, setDistrictFilter] = useState<string>('');
  const [highlightRates, setHighlightRates] = useState(false);

  // Auto-sliding product carousel state
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [isSliderHovered, setIsSliderHovered] = useState(false);

  // Auto-sliding MCC Staff operations showcase state
  const [currentStaffSlideIndex, setCurrentStaffSlideIndex] = useState(0);
  const [isStaffSliderHovered, setIsStaffSliderHovered] = useState(false);

  const [inquiryForm, setInquiryForm] = useState({
    businessName: '',
    contactName: '',
    phoneOrEmail: '',
    productFocus: 'Full Jamukaya Product Lineup',
    region: '',
  });
  const [inquiryError, setInquiryError] = useState('');
  const [inquiryErrorTick, setInquiryErrorTick] = useState(0);
  const [inquirySubmitting, setInquirySubmitting] = useState(false);
  const [inquirySubmitted, setInquirySubmitted] = useState(false);

  const regionSelectRef = useRef<HTMLSelectElement>(null);
  const homeRootRef = useRef<HTMLDivElement>(null);
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    const qLang = new URLSearchParams(location.search).get('lang');
    if (qLang === 'sw' || qLang === 'en') {
      setLang(qLang);
      return;
    }
    if (readSavedLanguage()) return;
    let active = true;
    fetchServerLocaleLanguage().then((serverLang) => {
      if (active && serverLang && !readSavedLanguage()) {
        setLang(serverLang);
      }
    });
    return () => {
      active = false;
    };
  }, [location.search]);

  const handleLanguageChange = (nextLang: SiteLanguage) => {
    setLang(nextLang);
    saveLanguagePreference(nextLang);
  };

  const t = HOME_TRANSLATIONS[lang];

  useEffect(() => {
    setMccs(publicDirectory);
  }, [publicDirectory]);

  useEffect(() => {
    if (!user) return;
    let active = true;

    async function hydrateAuthenticatedDirectory() {
      try {
        const mccsSnap = await getDocs(collection(db, 'mccs'));
        if (!active) return;

        const liveMccs: PublicMccItem[] = mccsSnap.docs.map((d) => {
          const data = d.data() as Record<string, any>;
          const loc = String(data.location || 'Tanzania').trim();
          const locParts = loc
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean);
          return {
            id: d.id,
            name: data.name || 'Jamukaya MCC',
            region: data.region || locParts[locParts.length - 1] || 'Lake Zone',
            district: data.district || locParts[0] || loc,
            location: loc,
            hours: data.hours || settings.dropOffCutoffHours || '06:00 – 10:30 · 16:00 – 18:00',
            phone:
              data.phone || data.contactPhone || settings.supportPhone || '+255 [0] 622 666 692',
            status: data.status || 'Active',
          };
        });

        if (liveMccs.length > 0) {
          setMccs(liveMccs);
        }
      } catch (err) {
        console.warn('Public directory fallback active:', err);
      }
    }

    hydrateAuthenticatedDirectory();
    syncPublicStatsToFirestore();
    return () => {
      active = false;
    };
  }, [user, settings.dropOffCutoffHours, settings.supportPhone]);

  const activeProducts = useMemo(() => {
    return (settings.products || []).filter((p) => p.active !== false);
  }, [settings.products]);

  const enabledSections = useMemo(() => {
    return (settings.homepageSections || DEFAULT_HOMEPAGE_SECTIONS).filter((s) => s.enabled !== false);
  }, [settings.homepageSections]);

  const enabledSectionKey = useMemo(
    () => enabledSections.map((s) => s.id).join('|'),
    [enabledSections]
  );

  const isSectionEnabled = (id: HomepageSectionId) => enabledSections.some((s) => s.id === id);

  useEffect(() => {
    if (currentSlideIndex >= activeProducts.length && activeProducts.length > 0) {
      setCurrentSlideIndex(0);
    }
  }, [activeProducts.length, currentSlideIndex]);

  const defaultContent = lang === 'sw' ? DEFAULT_HOMEPAGE_CONTENT_SW : DEFAULT_HOMEPAGE_CONTENT;
  const hc =
    lang === 'sw'
      ? (settings.homepageContentSw || DEFAULT_HOMEPAGE_CONTENT_SW)
      : (settings.homepageContent || DEFAULT_HOMEPAGE_CONTENT);
  const slideIntervalMs = Math.max(1500, Number(hc.products?.slideIntervalMs) || 3500);

  // Auto-advance product slides at configurable interval unless hovered
  useEffect(() => {
    if (isSliderHovered || activeProducts.length <= 1) return;
    const timer = window.setInterval(() => {
      setCurrentSlideIndex((prev) => (prev + 1) % activeProducts.length);
    }, slideIntervalMs);
    return () => window.clearInterval(timer);
  }, [isSliderHovered, activeProducts.length, slideIntervalMs]);

  const currentProduct = activeProducts[currentSlideIndex] || activeProducts[0];

  const staffSlides: StaffSlideItem[] = useMemo(() => {
    const configured = hc.staff?.slides;
    const fallbackSlides = lang === 'sw' ? DEFAULT_STAFF_SLIDES_SW : DEFAULT_STAFF_SLIDES;
    return Array.isArray(configured) && configured.length > 0 ? configured : fallbackSlides;
  }, [hc.staff?.slides, lang]);
  const staffSlideIntervalMs = Math.max(1500, Number(hc.staff?.slideIntervalMs) || 3800);

  useEffect(() => {
    if (currentStaffSlideIndex >= staffSlides.length && staffSlides.length > 0) {
      setCurrentStaffSlideIndex(0);
    }
  }, [staffSlides.length, currentStaffSlideIndex]);

  useEffect(() => {
    if (isStaffSliderHovered || staffSlides.length <= 1) return;
    const timer = window.setInterval(() => {
      setCurrentStaffSlideIndex((prev) => (prev + 1) % staffSlides.length);
    }, staffSlideIntervalMs);
    return () => window.clearInterval(timer);
  }, [isStaffSliderHovered, staffSlides.length, staffSlideIntervalMs]);

  const currentStaffSlide = staffSlides[currentStaffSlideIndex] || staffSlides[0];

  const handleStepStaffSlide = (dir: 'prev' | 'next') => {
    if (staffSlides.length === 0) return;
    setCurrentStaffSlideIndex((prev) =>
      dir === 'next'
        ? (prev + 1) % staffSlides.length
        : (prev - 1 + staffSlides.length) % staffSlides.length
    );
  };

  const impactStats = useMemo(() => {
    const cfgStats = settings.impactMetrics || {
      activeFarmers: 2400,
      activeMccs: 6,
      dailyLitersHq: 45000,
      showActiveFarmers: true,
      showActiveMccs: true,
      showDailyLitersHq: true,
    };

    const fallbackMccs = directoryFromDb && mccs.length > 0
      ? mccs.filter((m) => m.status === 'Active').length || mccs.length
      : Number(cfgStats.activeMccs ?? 6);

    return {
      activeFarmers: livePublicStats ? livePublicStats.activeFarmers : Number(cfgStats.activeFarmers ?? 2400),
      activeMccs: livePublicStats ? livePublicStats.activeMccs : fallbackMccs,
      dailyLitersHq: livePublicStats ? livePublicStats.dailyLitersHq : Number(cfgStats.dailyLitersHq ?? 45000),
      showActiveFarmers: cfgStats.showActiveFarmers !== false,
      showActiveMccs: cfgStats.showActiveMccs !== false,
      showDailyLitersHq: cfgStats.showDailyLitersHq !== false,
    };
  }, [livePublicStats, settings.impactMetrics, directoryFromDb, mccs]);

  const regions = useMemo(() => {
    const unique = Array.from(new Set(mccs.map((m) => m.region).filter(Boolean))).sort();
    return ['All Regions', ...unique];
  }, [mccs]);

  const filteredMccs = useMemo(() => {
    return mccs.filter((mcc) => {
      const matchesRegion = selectedRegion === 'All Regions' || mcc.region === selectedRegion;
      const q = districtFilter.trim().toLowerCase();
      const matchesDistrict =
        !q ||
        (mcc.district || '').toLowerCase().includes(q) ||
        (mcc.name || '').toLowerCase().includes(q) ||
        (mcc.region || '').toLowerCase().includes(q) ||
        (mcc.location || '').toLowerCase().includes(q);
      return matchesRegion && matchesDistrict;
    });
  }, [mccs, selectedRegion, districtFilter]);

  const scrollToSection = (id: string) => {
    setMobileNavOpen(false);
    const el = document.getElementById(id);
    if (!el) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(el, { offset: -64, duration: 1.1 });
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const scrollToTop = () => {
    setMobileNavOpen(false);
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { duration: 1.05 });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleFindNearestMcc = () => {
    scrollToSection('locations');
    setTimeout(() => {
      regionSelectRef.current?.focus();
    }, 350);
  };

  const handleDropOffRatesClick = () => {
    setHighlightRates(true);
    scrollToSection('dropoff-rates');
    setTimeout(() => setHighlightRates(false), 2600);
  };

  const handleStaffPortalClick = () => {
    if (user) {
      const target =
        effectiveRole === 'Admin' || effectiveRole === 'Super User' ? '/admin' : '/dashboard';
      navigate(target);
    } else {
      navigate('/login');
    }
  };

  const handleStepSlide = (dir: 'prev' | 'next') => {
    if (activeProducts.length === 0) return;
    setCurrentSlideIndex((prev) =>
      dir === 'next'
        ? (prev + 1) % activeProducts.length
        : (prev - 1 + activeProducts.length) % activeProducts.length
    );
  };

  const handleSelectProductInquiry = (productName: string) => {
    setInquirySubmitted(false);
    setInquiryError('');
    setInquiryForm((prev) => ({ ...prev, productFocus: productName }));
    scrollToSection('wholesale');
  };

  const handleWholesaleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInquiryError('');

    const businessName = inquiryForm.businessName.trim();
    const contactName = inquiryForm.contactName.trim();
    const phoneOrEmail = inquiryForm.phoneOrEmail.trim();
    const region = inquiryForm.region.trim();

    if (businessName.length < 2 || contactName.length < 2) {
      setInquiryError(t.wholesale.errBusinessContact);
      setInquiryErrorTick((n) => n + 1);
      return;
    }

    const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(phoneOrEmail);
    const isValidPhone = /^[+\d\s()[\]-]{7,24}$/.test(phoneOrEmail);

    if (!isValidEmail && !isValidPhone) {
      setInquiryError(t.wholesale.errPhoneEmail);
      setInquiryErrorTick((n) => n + 1);
      return;
    }

    setInquirySubmitting(true);
    try {
      await addDoc(collection(db, 'wholesale_inquiries'), {
        businessName: businessName.slice(0, 150),
        contactName: contactName.slice(0, 120),
        phoneOrEmail: phoneOrEmail.slice(0, 150),
        productFocus: (inquiryForm.productFocus || 'Full Jamukaya Product Lineup').slice(0, 120),
        region: region.slice(0, 120),
        status: 'New',
        createdAt: new Date().toISOString(),
      });
      setInquirySubmitted(true);
    } catch (err) {
      console.error('Failed to submit wholesale inquiry:', err);
      setInquiryError(
        `${t.wholesale.errSubmitFailed} ${settings.wholesaleEmail || settings.supportEmail}`
      );
      setInquiryErrorTick((n) => n + 1);
    } finally {
      setInquirySubmitting(false);
    }
  };

  const milkPricePerLiter = Number(settings.milkPrice) || 1200;
  const supportPhone = settings.supportPhone || '+255 [0] 622 666 692';
  const supportEmail = settings.supportEmail || 'info@jambogrouptz.net';
  const wholesaleEmail = settings.wholesaleEmail || supportEmail;
  const companyAddress =
    settings.companyAddress || 'P.O Box 71. Ibadakuli, Mwanza Road, Shinyanya - Tanzania';
  const dropOffHours =
    lang === 'sw'
      ? (settings.dropOffCutoffHoursSw || settings.dropOffCutoffHours || '06:00 – 10:30 EAT · 16:00 – 18:00 EAT')
      : (settings.dropOffCutoffHours || '06:00 – 10:30 EAT · 16:00 – 18:00 EAT');
  const payoutSchedule =
    lang === 'sw'
      ? (settings.payoutScheduleSw || t.hero.payoutSchedule)
      : (settings.payoutSchedule || 'Bi-Weekly & Direct Mobile/Bank Settlement');

  const interpolate = (text?: string) =>
    (text || '')
      .replace(/\{\{dropOffHours\}\}/g, dropOffHours)
      .replace(/\{\{milkPrice\}\}/g, formatNumber(milkPricePerLiter, 0))
      .replace(/\{\{payoutSchedule\}\}/g, payoutSchedule);

  const navCopy = hc.nav || defaultContent.nav;
  const heroCopy = hc.hero || defaultContent.hero;
  const farmersCopy = hc.farmers || defaultContent.farmers;
  const staffCopy = hc.staff || defaultContent.staff;
  const productsCopy = hc.products || defaultContent.products;
  const wholesaleCopy = hc.wholesale || defaultContent.wholesale;
  const impactCopy = hc.impact || defaultContent.impact;
  const footerCopy = hc.footer || defaultContent.footer;

  // Lenis smooth scroll engine (initialized once)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const lenis = new Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      touchMultiplier: 1.4,
    });
    lenisRef.current = lenis;
    lenis.on('scroll', ScrollTrigger.update);

    const tickerFn = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tickerFn);
    gsap.ticker.lagSmoothing(0);

    return () => {
      gsap.ticker.remove(tickerFn);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  // GSAP entrance, hero photo parallax & ScrollTrigger section reveals
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = gsap.context(() => {
      gsap.from('.gsap-hero-item', {
        y: 26,
        opacity: 0,
        duration: 0.72,
        stagger: 0.08,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });

      gsap.from('.gsap-hero-photo-img', {
        scale: 1.08,
        duration: 1.1,
        ease: 'power2.out',
        clearProps: 'transform',
      });

      const heroEl = document.getElementById('hero');
      if (heroEl) {
        gsap.to('.gsap-hero-photo-img', {
          yPercent: 6,
          scale: 1.04,
          ease: 'none',
          scrollTrigger: {
            trigger: heroEl,
            start: 'top top',
            end: 'bottom top',
            scrub: true,
          },
        });
      }

      gsap.utils.toArray<HTMLElement>('[data-gsap-reveal]').forEach((el) => {
        gsap.from(el, {
          y: 28,
          opacity: 0,
          duration: 0.72,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: el,
            start: 'top 89%',
            once: true,
          },
        });
      });

      gsap.utils.toArray<HTMLElement>('[data-gsap-stagger-group]').forEach((group) => {
        const items = group.querySelectorAll<HTMLElement>('[data-gsap-stagger-item]');
        if (items.length === 0) return;
        gsap.from(items, {
          y: 24,
          opacity: 0,
          duration: 0.65,
          stagger: 0.09,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: group,
            start: 'top 88%',
            once: true,
          },
        });
      });

      ScrollTrigger.refresh();
    }, homeRootRef);

    return () => {
      ctx.revert();
    };
  }, [enabledSectionKey]);

  // GSAP count-up for live impact strip figures
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = gsap.context(() => {
      const counters = gsap.utils.toArray<HTMLElement>('[data-impact-target]');
      if (counters.length === 0) return;
      const impactSection = document.getElementById('impact');
      if (!impactSection) return;

      counters.forEach((el) => {
        const target = Number(el.dataset.impactTarget || '0');
        const suffix = el.dataset.impactSuffix || '';
        const proxy = { val: 0 };
        gsap.to(proxy, {
          val: target,
          duration: 1.35,
          ease: 'power2.out',
          scrollTrigger: {
            trigger: impactSection,
            start: 'top 88%',
            once: true,
          },
          onUpdate: () => {
            el.textContent = `${formatNumber(Math.round(proxy.val), 0)}${suffix}`;
          },
        });
      });
    }, homeRootRef);

    return () => ctx.revert();
  }, [impactStats.activeFarmers, impactStats.activeMccs, impactStats.dailyLitersHq]);

  return (
    <div
      ref={homeRootRef}
      className="min-h-dvh bg-[#FFFFFF] text-[#171717] font-sans neu-scope selection:bg-[#D9232E]/15 selection:text-[#D9232E]"
    >
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 neu-bar border-b border-primary/15">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Company Logo */}
          <button
            type="button"
            onClick={scrollToTop}
            className="flex items-center gap-2.5 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9232E]/40 rounded"
            aria-label="Jamukaya Home"
          >
            {settings.logoRed || settings.logoUrl ? (
              <Logo variant="red" className="h-9 sm:h-10 w-auto" />
            ) : (
              <span className="text-xl font-black tracking-tight text-[#D9232E] whitespace-nowrap">
                Jamukaya
              </span>
            )}
          </button>

          {/* Center: For Farmers | MCC Staff | Our Products | Locations */}
          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-4 text-sm font-semibold text-neutral-700"
          >
            {isSectionEnabled('farmers') && (
              <button
                type="button"
                onClick={() => scrollToSection('farmers')}
                className="hover:text-[#D9232E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {navCopy.farmersLabel || t.nav.farmers}
              </button>
            )}
            {isSectionEnabled('farmers') && isSectionEnabled('staff') && (
              <span aria-hidden="true" className="text-neutral-300 select-none">
                |
              </span>
            )}
            {isSectionEnabled('staff') && (
              <button
                type="button"
                onClick={() => scrollToSection('staff')}
                className="hover:text-[#D9232E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {navCopy.staffLabel || t.nav.staff}
              </button>
            )}
            {(isSectionEnabled('farmers') || isSectionEnabled('staff')) && isSectionEnabled('products') && (
              <span aria-hidden="true" className="text-neutral-300 select-none">
                |
              </span>
            )}
            {isSectionEnabled('products') && (
              <button
                type="button"
                onClick={() => scrollToSection('products')}
                className="hover:text-[#D9232E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {navCopy.productsLabel || t.nav.products}
              </button>
            )}
            {isSectionEnabled('farmers') && (
              <>
                <span aria-hidden="true" className="text-neutral-300 select-none">
                  |
                </span>
                <button
                  type="button"
                  onClick={() => scrollToSection('locations')}
                  className="hover:text-[#D9232E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {navCopy.locationsLabel || t.nav.locations}
                </button>
              </>
            )}
          </nav>

          {/* Right: Language Switcher + Staff Login + Drop-Off Rates */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label={t.nav.langSwitchAria}
              className="inline-flex items-center p-1 rounded-xl neu-inset border border-primary/15"
            >
              <Globe size={13} className="text-primary mx-1.5 shrink-0 hidden sm:block" aria-hidden="true" />
              <button
                type="button"
                onClick={() => handleLanguageChange('sw')}
                className={cn(
                  'px-2.5 py-1 text-[11px] font-black rounded-lg transition-all cursor-pointer',
                  lang === 'sw'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-neutral-700 hover:text-primary'
                )}
              >
                SW
              </button>
              <button
                type="button"
                onClick={() => handleLanguageChange('en')}
                className={cn(
                  'px-2.5 py-1 text-[11px] font-black rounded-lg transition-all cursor-pointer',
                  lang === 'en'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-neutral-700 hover:text-primary'
                )}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={handleStaffPortalClick}
              className="px-3 sm:px-4 py-2 text-xs font-bold text-[#171717] bg-white border-2 border-[#F4B400] hover:bg-[#F4B400]/15 rounded-xl neu-icon-tile transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F4B400]"
            >
              {user
                ? (navCopy.staffPortalLabel || t.nav.staffPortal)
                : (navCopy.staffLoginLabel || t.nav.staffLogin)}
            </button>

            {isSectionEnabled('hero') && (
              <button
                type="button"
                onClick={handleDropOffRatesClick}
                className="hidden sm:inline-flex items-center px-4 py-2 text-xs font-bold text-white bg-[#D9232E] hover:bg-[#B81C26] rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9232E]/40"
              >
                {navCopy.ratesButtonLabel || t.nav.ratesButton}
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="lg:hidden p-2 text-neutral-800 bg-white border border-neutral-200/80 neu-icon-tile hover:bg-primary/5 rounded-xl transition-colors"
              aria-label="Toggle navigation menu"
            >
              {mobileNavOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer Navigation */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-primary/15 neu-surface px-4 py-3 flex flex-wrap items-center gap-2">
            {isSectionEnabled('farmers') && (
              <button
                type="button"
                onClick={() => scrollToSection('farmers')}
                className="px-3 py-2 text-xs font-bold text-neutral-800 bg-white border border-neutral-200/80 neu-icon-tile rounded-xl hover:text-[#D9232E] whitespace-nowrap"
              >
                {navCopy.farmersLabel || t.nav.farmers}
              </button>
            )}
            {isSectionEnabled('staff') && (
              <button
                type="button"
                onClick={() => scrollToSection('staff')}
                className="px-3 py-2 text-xs font-bold text-neutral-800 bg-white border border-neutral-200/80 neu-icon-tile rounded-xl hover:text-[#D9232E] whitespace-nowrap"
              >
                {navCopy.staffLabel || t.nav.staff}
              </button>
            )}
            {isSectionEnabled('products') && (
              <button
                type="button"
                onClick={() => scrollToSection('products')}
                className="px-3 py-2 text-xs font-bold text-neutral-800 bg-white border border-neutral-200/80 neu-icon-tile rounded-xl hover:text-[#D9232E] whitespace-nowrap"
              >
                {navCopy.productsLabel || t.nav.products}
              </button>
            )}
            {isSectionEnabled('farmers') && (
              <button
                type="button"
                onClick={() => scrollToSection('locations')}
                className="px-3 py-2 text-xs font-bold text-neutral-800 bg-white border border-neutral-200/80 neu-icon-tile rounded-xl hover:text-[#D9232E] whitespace-nowrap"
              >
                {navCopy.locationsLabel || t.nav.locations}
              </button>
            )}
            {isSectionEnabled('hero') && (
              <button
                type="button"
                onClick={handleDropOffRatesClick}
                className="sm:hidden ml-auto px-3.5 py-2 text-xs font-bold text-white bg-[#D9232E] rounded-xl whitespace-nowrap"
              >
                {navCopy.ratesButtonLabel || t.nav.ratesButton}
              </button>
            )}
          </div>
        )}
      </header>

      <main>
        {enabledSections.map((sec, idx) => {
          const isLast = idx === enabledSections.length - 1;
          switch (sec.id) {
            case 'hero':
              return (
                <section
                  key="hero"
                  id="hero"
                  className="relative w-full min-h-[calc(100dvh-64px)] lg:min-h-[680px] overflow-hidden bg-[#111111] border-b border-primary/20 flex flex-col justify-between"
                >
                  {/* Full-Bleed Hero Photograph Layer Occupying Entire Landing Viewport */}
                  <div className="absolute inset-0 z-0 overflow-hidden">
                    <div className="gsap-hero-photo-img w-full h-full">
                      <MediaWithFallback
                        src={heroCopy.imageUrl || heroDropoffImg}
                        alt={settings.heroHeadline || 'Jamukaya Morning Milk Drop-Off'}
                        fallbackTitle="Jamukaya Morning Milk Drop-Off"
                        className="w-full h-full object-cover object-center"
                      />
                    </div>
                    <div
                      className="absolute inset-0 bg-gradient-to-r from-black/82 via-black/52 to-black/25"
                      aria-hidden="true"
                    />
                    <div
                      className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/35"
                      aria-hidden="true"
                    />
                  </div>

                  {/* Hero Foreground Overlay Content Stack */}
                  <div className="relative z-10 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16 pb-12 sm:pb-16 flex-1 flex flex-col justify-center">
                    <div className="max-w-2xl space-y-5 sm:space-y-6 py-2">
                      <h1 className="gsap-hero-item text-[clamp(3rem,6.5vw,5.25rem)] font-black tracking-tight leading-[0.98] text-white text-balance drop-shadow-[0_4px_24px_rgba(0,0,0,0.45)]">
                        {(lang === 'sw' ? settings.heroHeadlineSw : settings.heroHeadline) || settings.heroHeadline || 'Jamukaya.'}
                      </h1>

                      <p className="gsap-hero-item text-base sm:text-lg text-white/90 leading-relaxed max-w-[54ch] font-medium">
                        {lang === 'sw'
                          ? (settings.heroSubheadlineSw || t.hero.subheadline)
                          : (settings.heroSubheadline || t.hero.subheadline)}
                      </p>

                      <div className="gsap-hero-item flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={handleFindNearestMcc}
                          className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-bold text-white bg-[#D9232E] hover:bg-[#B81C26] rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-lg shadow-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9232E]/50"
                        >
                          {heroCopy.primaryCtaLabel || t.hero.primaryCta}
                          <ArrowRight size={16} aria-hidden="true" />
                        </button>
                      </div>

                      <div
                        id="dropoff-rates"
                        className={cn(
                          'gsap-hero-item p-4 sm:p-5 neu-dark-glass border border-white/20 grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl transition-all duration-300 scroll-mt-24',
                          highlightRates && 'bg-black/80 ring-2 ring-[#F4B400]'
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className="w-2.5 h-10 rounded-full bg-[#F4B400] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <div>
                            <p className="text-xs font-bold text-white/75">
                              {heroCopy.rateLabel || t.hero.rateLabel}
                            </p>
                            <p className="text-lg font-black text-white tabular-nums">
                              TSh {formatNumber(milkPricePerLiter, 0)} / {t.hero.perLiter}
                            </p>
                            <p className="text-[11px] font-medium text-white/80">
                              {payoutSchedule}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-start gap-3">
                          <div
                            className="w-2.5 h-10 rounded-full bg-[#22C55E] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <div>
                            <p className="text-xs font-bold text-white/75">
                              {heroCopy.qualityLabel || t.hero.qualityLabel}
                            </p>
                            <p className="text-lg font-black text-[#4ADE80]">
                              {heroCopy.qualityValue || t.hero.qualityValue}
                            </p>
                            <p className="text-[11px] font-medium text-white/80 tabular-nums">
                              {t.hero.intakePrefix}: {dropOffHours}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              );

            case 'farmers': {
              const stepItems = farmersCopy.steps || [];

              return (
                <section key="farmers" id="farmers" className="bg-[#FFFFFF] border-b border-primary/15 scroll-mt-16">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 space-y-10">
            <div data-gsap-reveal className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <h2 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-neutral-900 text-balance">
                  {farmersCopy.headline || t.farmers.headline}
                </h2>
              </div>
              {(farmersCopy.trustBadge || t.farmers.trustBadge) && (
                <div className="inline-flex items-center gap-2 text-xs font-bold text-[#1E7E34]">
                  <ShieldCheck size={16} aria-hidden="true" />
                  <span>{farmersCopy.trustBadge || t.farmers.trustBadge}</span>
                </div>
              )}
            </div>

            {Array.isArray(stepItems) && stepItems.length > 0 && (
              <div
                data-gsap-stagger-group
                className={cn(
                  'grid grid-cols-1 gap-6',
                  stepItems.length === 1
                    ? 'md:grid-cols-1'
                    : stepItems.length === 2
                    ? 'md:grid-cols-2'
                    : 'md:grid-cols-3'
                )}
              >
                {stepItems.map((step, sIdx) => {
                  const toneColor =
                    step.accentTone === 'green'
                      ? 'text-[#1E7E34]'
                      : step.accentTone === 'gold'
                      ? 'text-[#D49B1A]'
                      : 'text-[#D9232E]';
                  const resolvedMeta = interpolate(step.metaText);
                  return (
                    <div
                      key={step.id || sIdx}
                      data-gsap-stagger-item
                      className="neu-card border border-neutral-200/80 rounded-2xl p-6 space-y-3 transition-transform duration-200 hover:-translate-y-0.5"
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-neutral-500">
                        <span className={cn('font-black text-sm tabular-nums', toneColor)}>
                          {step.stepNumber || `0${sIdx + 1}.`}
                        </span>
                        {resolvedMeta && (
                          <span
                            className={cn(
                              'tabular-nums inline-flex items-center gap-1',
                              step.accentTone === 'green'
                                ? 'text-[#1E7E34]'
                                : step.accentTone === 'gold'
                                ? 'text-neutral-900 font-bold'
                                : ''
                            )}
                          >
                            {step.accentTone === 'green' && <CheckCircle2 size={13} aria-hidden="true" />}
                            {resolvedMeta}
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-black text-neutral-900">{step.title}</h3>
                      <p className="text-sm text-neutral-700 leading-relaxed">
                        {interpolate(step.description)}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Interactive MCC Locator (#locations) */}
            <div
              id="locations"
              data-gsap-reveal
              className="neu-surface border border-neutral-200/80 rounded-2xl p-5 sm:p-8 space-y-6 scroll-mt-20"
            >
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-primary/15">
                <div className="space-y-1">
                  <h3 className="text-xl font-black text-neutral-900">
                    {farmersCopy.locatorHeadline || t.farmers.locatorHeadline}
                  </h3>
                  <p className="text-sm text-neutral-600">
                    {farmersCopy.locatorSubheadline || t.farmers.locatorSubheadline}
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 w-full lg:w-auto">
                  <div className="flex flex-col gap-1 min-w-[170px]">
                    <label htmlFor="mcc-region-filter" className="text-xs font-bold text-neutral-600">
                      {t.farmers.regionLabel}
                    </label>
                    <select
                      ref={regionSelectRef}
                      id="mcc-region-filter"
                      value={selectedRegion}
                      onChange={(e) => setSelectedRegion(e.target.value)}
                      className="h-10 px-3 neu-inset border border-neutral-200/90 rounded-xl text-sm font-semibold text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D9232E]/30"
                    >
                      {regions.map((region) => (
                        <option key={region} value={region}>
                          {region === 'All Regions' ? t.farmers.allRegionsLabel : region}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1 min-w-[200px]">
                    <label
                      htmlFor="mcc-district-filter"
                      className="text-xs font-bold text-neutral-600"
                    >
                      {t.farmers.districtLabel}
                    </label>
                    <input
                      id="mcc-district-filter"
                      type="text"
                      value={districtFilter}
                      onChange={(e) => setDistrictFilter(e.target.value)}
                      placeholder={t.farmers.districtPlaceholder}
                      className="h-10 px-3 neu-inset border border-neutral-200/90 rounded-xl text-sm font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D9232E]/30"
                    />
                  </div>
                </div>
              </div>

              {filteredMccs.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredMccs.map((mcc) => {
                    const isOpen = mcc.status === 'Active';
                    const mccPhone = mcc.phone || supportPhone;
                    return (
                      <div
                        key={mcc.id}
                        className="p-4 sm:p-5 rounded-xl neu-card border border-neutral-200/80 flex flex-col justify-between gap-4 transition-transform duration-200 hover:-translate-y-0.5"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="text-base font-black text-neutral-900 leading-snug">
                              {mcc.name}
                            </h4>
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 text-xs font-bold whitespace-nowrap shrink-0',
                                isOpen ? 'text-[#1E7E34]' : 'text-neutral-600'
                              )}
                            >
                              <CheckCircle2 size={13} aria-hidden="true" />
                              {isOpen ? t.farmers.statusActive : t.farmers.statusPlanned}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs text-neutral-600 font-medium">
                            <MapPin size={13} className="text-[#D9232E] shrink-0" aria-hidden="true" />
                            <span>
                              {mcc.district} · {mcc.region}
                            </span>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-primary/10 space-y-2 text-xs">
                          <div className="flex items-center gap-2 text-neutral-700 font-medium tabular-nums">
                            <Clock size={13} className="text-neutral-500 shrink-0" aria-hidden="true" />
                            <span>{mcc.hours || dropOffHours}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <a
                              href={toTelHref(mccPhone)}
                              className="inline-flex items-center gap-2 font-bold text-[#D9232E] hover:underline tabular-nums"
                            >
                              <Phone size={13} aria-hidden="true" />
                              <span>{mccPhone}</span>
                            </a>
                            <CopyActionButton value={mccPhone} iconOnly title={t.footer.copyContactLabel} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-10 text-center space-y-3">
                  <p className="text-sm font-semibold text-neutral-700">
                    {t.farmers.emptyFilter}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRegion('All Regions');
                      setDistrictFilter('');
                    }}
                    className="px-4 py-2 text-xs font-bold text-[#D9232E] bg-white border border-[#D9232E]/40 rounded-xl neu-icon-tile hover:bg-[#D9232E]/5 transition-all cursor-pointer"
                  >
                    {t.farmers.resetFilter}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
              );
            }

            case 'staff': {
              const slideHeader = currentStaffSlide.header;
              const slideHighlight = currentStaffSlide.highlightLabel;
              const slideSummary = currentStaffSlide.summary;

              const highlightTone =
                currentStaffSlide?.highlightColor === 'red'
                  ? 'text-[#FF6B74]'
                  : currentStaffSlide?.highlightColor === 'green'
                  ? 'text-[#4ADE80]'
                  : currentStaffSlide?.highlightColor === 'gold'
                  ? 'text-[#F4B400]'
                  : 'text-white';

              return (
                <section key="staff" id="staff" className="bg-[#111111] border-b border-primary/20 scroll-mt-16">
                  <div
                    onMouseEnter={() => setIsStaffSliderHovered(true)}
                    onMouseLeave={() => setIsStaffSliderHovered(false)}
                    className="relative w-full min-h-[540px] sm:min-h-[600px] lg:min-h-[660px] overflow-hidden bg-[#111111] flex flex-col justify-between"
                  >
                    {/* Full-Bleed MCC Operations Slide Photograph */}
                    <div key={currentStaffSlide.id} className="absolute inset-0 animate-in fade-in duration-700">
                      <MediaWithFallback
                        src={resolveStaffSlideImage(currentStaffSlide.imageUrl)}
                        alt={slideHeader}
                        fallbackTitle={slideHeader}
                        className="w-full h-full object-cover object-center"
                      />
                      <div
                        className="absolute inset-0 bg-gradient-to-r from-black/82 via-black/55 to-black/25"
                        aria-hidden="true"
                      />
                      <div
                        className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/40"
                        aria-hidden="true"
                      />
                    </div>

                    {staffSlides.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleStepStaffSlide('prev')}
                          aria-label="Previous operations standard slide"
                          className="absolute left-3 sm:left-4 lg:left-8 top-1/2 -translate-y-1/2 z-20 h-9 w-9 sm:h-11 sm:w-11 flex items-center justify-center rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/20 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_20px_-4px_rgba(0,0,0,0.5)] transition-all cursor-pointer"
                        >
                          <ChevronLeft size={20} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStepStaffSlide('next')}
                          aria-label="Next operations standard slide"
                          className="absolute right-3 sm:right-4 lg:right-8 top-1/2 -translate-y-1/2 z-20 h-9 w-9 sm:h-11 sm:w-11 flex items-center justify-center rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/20 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_20px_-4px_rgba(0,0,0,0.5)] transition-all cursor-pointer"
                        >
                          <ChevronRight size={20} />
                        </button>
                      </>
                    )}

                    {/* Foreground Overlaid Standards Content & Controls */}
                    <div
                      data-gsap-reveal
                      className="relative z-10 max-w-[1280px] w-full mx-auto px-14 sm:px-16 lg:px-20 py-12 sm:py-16 lg:py-20 flex-1 flex flex-col justify-between gap-10"
                    >
                      <div className="max-w-2xl space-y-4 my-auto py-2">
                        <div key={currentStaffSlide.id} className="space-y-3 animate-in fade-in duration-500">
                          {slideHighlight && (
                            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
                              {renderStandardIcon(currentStaffSlide.icon, true)}
                              <span className={cn('tabular-nums', highlightTone)}>
                                {slideHighlight}
                              </span>
                            </div>
                          )}

                          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white text-balance leading-[1.03] drop-shadow-[0_4px_20px_rgba(0,0,0,0.45)]">
                            {slideHeader}
                          </h2>

                          <p className="text-sm sm:text-base text-white/90 leading-relaxed max-w-[58ch] font-medium">
                            {slideSummary}
                          </p>
                        </div>
                      </div>

                      <div className="pt-5 border-t border-white/15 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
                        {staffSlides.length > 1 ? (
                          <div
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/35 backdrop-blur-md border border-white/15 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
                            aria-label="Operations slide indicator"
                          >
                            {staffSlides.map((slide, sIdx) => {
                              const isActive = sIdx === currentStaffSlideIndex;
                              return (
                                <button
                                  key={slide.id}
                                  type="button"
                                  onClick={() => setCurrentStaffSlideIndex(sIdx)}
                                  aria-label={`View slide ${sIdx + 1}: ${slide.header}`}
                                  aria-current={isActive ? 'true' : undefined}
                                  className={cn(
                                    'h-2 rounded-full transition-all duration-300 cursor-pointer',
                                    isActive ? 'w-8 bg-[#F4B400]' : 'w-2 bg-white/45 hover:bg-white/80'
                                  )}
                                />
                              );
                            })}
                          </div>
                        ) : (
                          <div />
                        )}

                        <button
                          type="button"
                          onClick={handleStaffPortalClick}
                          className="px-5 py-2.5 text-xs font-bold text-[#171717] bg-[#F4B400] hover:bg-[#E0A500] rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-lg shadow-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F4B400]"
                        >
                          {user
                            ? (staffCopy.portalCtaLoggedIn || t.staff.portalLoggedIn)
                            : (staffCopy.portalCtaLoggedOut || t.staff.portalLoggedOut)}
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              );
            }

            case 'products': {
              const prodShelfLife = lang === 'sw'
                ? (currentProduct?.shelfLifeSw || t.products.shelfLifeMap[currentProduct?.shelfLife || ''] || currentProduct?.shelfLife)
                : currentProduct?.shelfLife;
              const prodStorage = lang === 'sw'
                ? (currentProduct?.storageTypeSw || t.products.storageMap[currentProduct?.storageType || ''] || currentProduct?.storageType)
                : currentProduct?.storageType;
              const prodTagline = lang === 'sw'
                ? (currentProduct?.taglineSw || t.products.taglineMap[currentProduct?.id || ''] || currentProduct?.tagline)
                : currentProduct?.tagline;

              return (
                <section key="products" id="products" className="bg-[#FFFFFF] border-b border-primary/15 scroll-mt-16">
          {/* Auto-Sliding Product Spotlight */}
          {currentProduct && (
            <div
              onMouseEnter={() => setIsSliderHovered(true)}
              onMouseLeave={() => setIsSliderHovered(false)}
              className="relative w-full min-h-[540px] sm:min-h-[620px] lg:min-h-[680px] overflow-hidden bg-[#111111] flex flex-col justify-between"
            >
              {/* Full-Bleed Background Image Layer */}
              <div key={currentProduct.id} className="absolute inset-0 animate-in fade-in duration-700">
                <MediaWithFallback
                  src={resolveProductImage(currentProduct)}
                  alt={`${currentProduct.name} — ${prodTagline}`}
                  fallbackTitle={currentProduct.name}
                  className="w-full h-full object-cover"
                />
                <div
                  className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/30 to-black/80"
                  aria-hidden="true"
                />
              </div>

              {/* Prev / Next Subtle Edge Controls */}
              <button
                type="button"
                onClick={() => handleStepSlide('prev')}
                aria-label="Previous product slide"
                className="hidden sm:flex absolute left-4 lg:left-8 top-1/2 -translate-y-1/2 z-20 h-11 w-11 items-center justify-center rounded-full bg-black/50 hover:bg-black/75 text-white border border-white/20 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_20px_-4px_rgba(0,0,0,0.5)] transition-all cursor-pointer"
              >
                <ChevronLeft size={22} />
              </button>
              <button
                type="button"
                onClick={() => handleStepSlide('next')}
                aria-label="Next product slide"
                className="hidden sm:flex absolute right-4 lg:right-8 top-1/2 -translate-y-1/2 z-20 h-11 w-11 items-center justify-center rounded-full bg-black/50 hover:bg-black/75 text-white border border-white/20 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_20px_-4px_rgba(0,0,0,0.5)] transition-all cursor-pointer"
              >
                <ChevronRight size={22} />
              </button>

              {/* Centered Top Content Stack */}
              <div data-gsap-reveal className="relative z-10 max-w-3xl mx-auto px-6 pt-12 sm:pt-16 text-center space-y-4">
                <p className="text-xs sm:text-sm font-bold tracking-wide text-white/95 tabular-nums">
                  {[currentProduct.packSizes, prodShelfLife, prodStorage]
                    .filter(Boolean)
                    .join('  ·  ')}
                </p>
                <h2 className="text-[clamp(2.5rem,5.5vw,4.5rem)] font-black tracking-tight leading-[1.03] text-white text-balance">
                  {currentProduct.name}
                </h2>
                <p className="text-lg sm:text-2xl font-medium text-white/95 leading-snug max-w-2xl mx-auto">
                  {prodTagline}
                </p>

                {/* Centered CTAs */}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-3">
                  <button
                    type="button"
                    onClick={() => handleSelectProductInquiry(currentProduct.name)}
                    className="px-6 py-2.5 rounded-full text-sm font-bold text-white bg-[#D9232E] hover:bg-[#B81C26] transition-all cursor-pointer"
                  >
                    {productsCopy.primaryCtaLabel || t.products.primaryCta}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectProductInquiry(currentProduct.name)}
                    className="px-6 py-2.5 rounded-full text-sm font-bold text-white bg-white/10 backdrop-blur-md border border-white/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_8px_20px_-6px_rgba(0,0,0,0.4)] hover:bg-white hover:text-[#171717] transition-all cursor-pointer"
                  >
                    {productsCopy.secondaryCtaLabel || t.products.secondaryCta}
                  </button>
                </div>
              </div>

              {/* Clean Slide Indicators */}
              <div className="relative z-10 max-w-3xl mx-auto w-full px-6 pb-8 sm:pb-10 text-center">

                <div
                  className="inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-full bg-black/35 backdrop-blur-md border border-white/15 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
                  role="tablist"
                  aria-label="Product slides"
                >
                  {activeProducts.map((prod, idx) => (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => setCurrentSlideIndex(idx)}
                      aria-label={`Show ${prod.name}`}
                      aria-selected={idx === currentSlideIndex}
                      className={cn(
                        'h-2 rounded-full transition-all duration-300 cursor-pointer',
                        idx === currentSlideIndex
                          ? 'w-8'
                          : 'w-2 bg-white/45 hover:bg-white/80'
                      )}
                      style={
                        idx === currentSlideIndex
                          ? { backgroundColor: prod.accentHex || '#F4B400' }
                          : undefined
                      }
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
              );
            }

            case 'wholesale':
              return (
                <section key="wholesale" id="wholesale" className="bg-[#FFFFFF] border-b border-primary/15 scroll-mt-16">
          <div data-gsap-reveal className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-5 space-y-4">
                <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-neutral-900 text-balance">
                  {wholesaleCopy.headline &&
                  wholesaleCopy.headline !==
                    'Stock Jamukaya Dairy Across Schools, Retailers & Regional Depots'
                    ? wholesaleCopy.headline
                    : t.wholesale.headline}
                </h2>
                <p className="text-sm text-neutral-700 leading-relaxed">
                  {wholesaleCopy.description || t.wholesale.description}
                </p>
                <div className="pt-2 space-y-3 text-xs font-semibold text-neutral-700">
                  <div className="flex items-center gap-2.5 tabular-nums">
                    <span className="w-8 h-8 rounded-lg bg-white border border-neutral-200/80 neu-icon-tile flex items-center justify-center shrink-0">
                      <Phone size={14} className="text-[#D9232E]" aria-hidden="true" />
                    </span>
                    <a href={toTelHref(supportPhone)} className="hover:text-[#D9232E] font-bold">
                      {supportPhone}
                    </a>
                    <CopyActionButton value={supportPhone} iconOnly title={t.footer.copyContactLabel} />
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-white border border-neutral-200/80 neu-icon-tile flex items-center justify-center shrink-0">
                      <Mail size={14} className="text-[#D9232E]" aria-hidden="true" />
                    </span>
                    <a href={`mailto:${wholesaleEmail}`} className="hover:text-[#D9232E] font-bold">
                      {wholesaleEmail}
                    </a>
                    <CopyActionButton value={wholesaleEmail} iconOnly title={t.footer.copyContactLabel} />
                  </div>
                  <p className="flex items-start gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-white border border-neutral-200/80 neu-icon-tile flex items-center justify-center shrink-0">
                      <MapPin size={14} className="text-[#D9232E]" aria-hidden="true" />
                    </span>
                    <span className="pt-1.5">{companyAddress}</span>
                  </p>
                </div>
              </div>

              <div className="lg:col-span-7 neu-surface border border-neutral-200/80 rounded-2xl p-6 sm:p-8">
                {inquirySubmitted ? (
                  <div className="space-y-4 py-4 animate-micro-pop">
                    <div className="inline-flex items-center gap-2 text-sm font-black text-[#1E7E34]">
                      <CheckCircle2 size={18} className="animate-check-draw" aria-hidden="true" />
                      {t.wholesale.submittedTitle}
                    </div>
                    <p className="text-sm text-neutral-700 leading-relaxed">
                      {t.wholesale.submittedBodyPrefix} <span className="font-bold">{inquiryForm.contactName}</span>.{' '}
                      {t.wholesale.submittedBodyMid} <span className="font-bold">{inquiryForm.productFocus}</span> (
                      {inquiryForm.businessName}) {t.wholesale.submittedBodyRecorded}{' '}
                      <span className="font-bold">{inquiryForm.phoneOrEmail}</span>{' '}
                      {t.wholesale.submittedBodyEnd}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setInquirySubmitted(false);
                        setInquiryForm({
                          businessName: '',
                          contactName: '',
                          phoneOrEmail: '',
                          productFocus: 'Full Jamukaya Product Lineup',
                          region: '',
                        });
                      }}
                      className="px-4 py-2 text-xs font-bold text-[#171717] bg-[#FFFFFF] border border-primary/20 rounded-xl hover:bg-primary/5 transition-colors cursor-pointer"
                    >
                      {t.wholesale.submitAnother}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleWholesaleSubmit} className="space-y-4" noValidate>
                    {inquiryError && (
                      <p
                        key={inquiryErrorTick}
                        className="animate-error-shake text-xs font-bold text-[#D9232E] bg-[#FFF5F5] border border-[#D9232E]/25 rounded-lg px-3 py-2"
                      >
                        {inquiryError}
                      </p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label
                          htmlFor="wholesale-business"
                          className="text-xs font-bold text-neutral-700"
                        >
                          {t.wholesale.businessLabel}
                        </label>
                        <input
                          id="wholesale-business"
                          type="text"
                          required
                          value={inquiryForm.businessName}
                          onChange={(e) =>
                            setInquiryForm({ ...inquiryForm, businessName: e.target.value })
                          }
                          placeholder={t.wholesale.businessPlaceholder}
                          className="w-full h-10 px-3 neu-inset border border-neutral-200/90 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D9232E]/30"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="wholesale-contact"
                          className="text-xs font-bold text-neutral-700"
                        >
                          {t.wholesale.contactLabel}
                        </label>
                        <input
                          id="wholesale-contact"
                          type="text"
                          required
                          value={inquiryForm.contactName}
                          onChange={(e) =>
                            setInquiryForm({ ...inquiryForm, contactName: e.target.value })
                          }
                          placeholder={t.wholesale.contactPlaceholder}
                          className="w-full h-10 px-3 neu-inset border border-neutral-200/90 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D9232E]/30"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="space-y-1">
                        <label
                          htmlFor="wholesale-phone-email"
                          className="text-xs font-bold text-neutral-700"
                        >
                          {t.wholesale.phoneEmailLabel}
                        </label>
                        <input
                          id="wholesale-phone-email"
                          type="text"
                          required
                          value={inquiryForm.phoneOrEmail}
                          onChange={(e) =>
                            setInquiryForm({ ...inquiryForm, phoneOrEmail: e.target.value })
                          }
                          placeholder="+255 6XX XXX XXX"
                          className="w-full h-10 px-3 neu-inset border border-neutral-200/90 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D9232E]/30"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="wholesale-region"
                          className="text-xs font-bold text-neutral-700"
                        >
                          {t.wholesale.regionLabel}
                        </label>
                        <input
                          id="wholesale-region"
                          type="text"
                          value={inquiryForm.region}
                          onChange={(e) =>
                            setInquiryForm({ ...inquiryForm, region: e.target.value })
                          }
                          placeholder={t.wholesale.regionPlaceholder}
                          className="w-full h-10 px-3 neu-inset border border-neutral-200/90 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D9232E]/30"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="wholesale-product"
                          className="text-xs font-bold text-neutral-700"
                        >
                          {t.wholesale.productLabel}
                        </label>
                        <select
                          id="wholesale-product"
                          value={inquiryForm.productFocus}
                          onChange={(e) =>
                            setInquiryForm({ ...inquiryForm, productFocus: e.target.value })
                          }
                          className="w-full h-10 px-3 neu-inset border border-neutral-200/90 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#D9232E]/30"
                        >
                          <option value="Full Jamukaya Product Lineup">
                            {t.wholesale.allLineupOption}
                          </option>
                          {(settings.products || []).map((p) => (
                            <option key={p.id} value={p.name}>
                              {p.name} ({p.category})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                      <span className="text-xs text-neutral-500">
                        {wholesaleCopy.footerNote || t.wholesale.footerNote}
                      </span>
                      <button
                        type="submit"
                        disabled={inquirySubmitting}
                        className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-bold text-white bg-[#D9232E] hover:bg-[#B81C26] rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {inquirySubmitting ? (
                          <LiquidPillLoader inline tone="white" size="xs" label={t.wholesale.submitting} />
                        ) : (
                          wholesaleCopy.submitButtonLabel || t.wholesale.submitButton
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </section>
              );

            case 'impact': {
              const visibleImpactItems = [
                impactStats.showActiveFarmers && {
                  key: 'farmers',
                  label: impactCopy.farmersLabel || t.impact.farmersLabel,
                  value: `${formatNumber(impactStats.activeFarmers, 0)}+`,
                  rawValue: impactStats.activeFarmers,
                  suffix: '+',
                  desc: impactCopy.farmersDesc || t.impact.farmersDesc,
                },
                impactStats.showActiveMccs && {
                  key: 'mccs',
                  label: impactCopy.mccsLabel || t.impact.mccsLabel,
                  value: formatNumber(impactStats.activeMccs, 0),
                  rawValue: impactStats.activeMccs,
                  suffix: '',
                  desc: impactCopy.mccsDesc || t.impact.mccsDesc,
                },
                impactStats.showDailyLitersHq && {
                  key: 'liters',
                  label: impactCopy.litersLabel || t.impact.litersLabel,
                  value: `${formatNumber(impactStats.dailyLitersHq, 0)}+ L`,
                  rawValue: impactStats.dailyLitersHq,
                  suffix: '+ L',
                  desc: impactCopy.litersDesc || t.impact.litersDesc,
                },
              ].filter(Boolean) as {
                key: string;
                label: string;
                value: string;
                rawValue: number;
                suffix: string;
                desc: string;
              }[];

              if (visibleImpactItems.length === 0) return null;

              return (
                <section
                  key="impact"
                  id="impact"
                  className={cn(
                    'bg-gradient-to-br from-[#D9232E] via-[#C0171A] to-[#98000b] text-white scroll-mt-16 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),inset_0_-2px_0_rgba(88,0,6,0.32)]',
                    isLast && 'border-b border-white/20'
                  )}
                >
                  <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-14">
                    <div
                      data-gsap-stagger-group
                      className={cn(
                        'grid grid-cols-1 gap-8',
                        visibleImpactItems.length === 2
                          ? 'md:grid-cols-2'
                          : visibleImpactItems.length >= 3
                          ? 'md:grid-cols-3'
                          : 'md:grid-cols-1'
                      )}
                    >
                      {visibleImpactItems.map((item, i) => (
                        <div
                          key={item.key}
                          data-gsap-stagger-item
                          className={cn(
                            'space-y-1',
                            i > 0 && 'md:border-l md:border-white/20 md:pl-8'
                          )}
                        >
                          <p className="text-xs font-bold uppercase tracking-wider text-white/80">
                            {item.label}
                          </p>
                          <p
                            data-impact-target={item.rawValue}
                            data-impact-suffix={item.suffix}
                            className="text-3xl sm:text-4xl font-black text-[#F4B400] tabular-nums"
                          >
                            {item.value}
                          </p>
                          <p className="text-xs text-white/85">{item.desc}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              );
            }

            default:
              return null;
          }
        })}
      </main>

      {/* Footer (Crimson Neumorphic Depth, Quick Actions & Contacts) */}
      <footer className="bg-gradient-to-b from-[#C0171A] via-[#B41316] to-[#98000b] text-white border-t border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
        <div data-gsap-reveal className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-14 space-y-10">
          {/* Quick Actions & Branding + Address/Phone */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center gap-3">
                {settings.logoWhite || settings.logoUrl ? (
                  <Logo variant="white" className="h-10 w-auto" />
                ) : (
                  <span className="text-2xl font-black tracking-tight text-white">Jamukaya</span>
                )}
              </div>
              <p className="text-sm font-bold text-white">
                {settings.companyName || 'Jambo Food Products Limited'}
              </p>
              <div className="space-y-1.5 text-xs text-white/90">
                <p className="flex items-start gap-2">
                  <MapPin size={14} className="text-[#F4B400] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{companyAddress}</span>
                </p>
                <p className="flex items-center gap-2 tabular-nums">
                  <Phone size={14} className="text-[#F4B400] shrink-0" aria-hidden="true" />
                  <a href={toTelHref(supportPhone)} className="hover:text-[#F4B400] font-semibold">
                    {supportPhone}
                  </a>
                </p>
                <p className="flex items-center gap-2">
                  <Mail size={14} className="text-[#F4B400] shrink-0" aria-hidden="true" />
                  <a href={`mailto:${supportEmail}`} className="hover:text-[#F4B400] font-semibold">
                    {supportEmail}
                  </a>
                </p>
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col sm:flex-row sm:items-center lg:justify-end gap-3">
              {isSectionEnabled('wholesale') ? (
                <button
                  type="button"
                  onClick={() => scrollToSection('wholesale')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-black text-[#171717] bg-[#F4B400] hover:bg-[#E0A500] rounded-xl transition-all text-center whitespace-normal sm:whitespace-nowrap cursor-pointer"
                >
                  <PackageCheck size={16} aria-hidden="true" className="shrink-0" />
                  {footerCopy.wholesaleCtaLabel || t.footer.wholesaleCta}
                </button>
              ) : (
                <a
                  href={`mailto:${wholesaleEmail}`}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-black text-[#171717] bg-[#F4B400] hover:bg-[#E0A500] rounded-xl transition-all text-center whitespace-normal sm:whitespace-nowrap"
                >
                  <PackageCheck size={16} aria-hidden="true" className="shrink-0" />
                  {footerCopy.wholesaleCtaLabel || t.footer.wholesaleCta}
                </a>
              )}

              <a
                href={toTelHref(supportPhone)}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold text-white bg-white/15 backdrop-blur-md hover:bg-white/25 border border-white/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),inset_0_-2px_0_rgba(88,0,6,0.35),0_8px_20px_-8px_rgba(45,0,3,0.45)] rounded-xl transition-all text-center whitespace-normal sm:whitespace-nowrap"
              >
                <Headphones size={16} aria-hidden="true" className="shrink-0" />
                {footerCopy.supportDeskPrefix || t.footer.supportDeskPrefix} · {supportPhone}
              </a>

              <Link
                to={user ? '/dashboard' : '/login'}
                className="inline-flex items-center justify-center px-4 py-3 text-xs font-bold text-white bg-white/5 border border-white/35 hover:bg-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),inset_0_-2px_0_rgba(88,0,6,0.32)] rounded-xl transition-all text-center whitespace-nowrap"
              >
                {user
                  ? (navCopy.staffPortalLabel || t.footer.operationsPortal)
                  : (navCopy.staffLoginLabel || t.footer.staffLogin)}
              </Link>
            </div>
          </div>

          <div className="pt-6 border-t border-white/15 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-white/80">
            <p className="font-semibold">
              {getResolvedFooterText(settings)}
            </p>
            <div className="flex flex-wrap items-center gap-5 font-semibold">
              {isSectionEnabled('farmers') && (
                <button
                  type="button"
                  onClick={() => scrollToSection('farmers')}
                  className="hover:text-white cursor-pointer"
                >
                  {navCopy.farmersLabel || t.nav.farmers}
                </button>
              )}
              {isSectionEnabled('staff') && (
                <button
                  type="button"
                  onClick={() => scrollToSection('staff')}
                  className="hover:text-white cursor-pointer"
                >
                  {navCopy.staffLabel || t.nav.staff}
                </button>
              )}
              {isSectionEnabled('products') && (
                <button
                  type="button"
                  onClick={() => scrollToSection('products')}
                  className="hover:text-white cursor-pointer"
                >
                  {navCopy.productsLabel || t.nav.products}
                </button>
              )}
              {isSectionEnabled('farmers') && (
                <button
                  type="button"
                  onClick={() => scrollToSection('locations')}
                  className="hover:text-white cursor-pointer"
                >
                  {navCopy.locationsLabel || t.nav.locations}
                </button>
              )}
              <a href={`mailto:${supportEmail}`} className="hover:text-[#F4B400]">
                {supportEmail}
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
