import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, setDoc, updateDoc, doc, deleteDoc, writeBatch, getDocs, orderBy } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { useSearchParams } from 'react-router-dom';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { syncPublicStatsToFirestore } from '../lib/syncPublicStats';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { Plus, Search, Trash2, Edit2, Check, X, FileText, Table as TableIcon, FileDown, AlertCircle, History, Upload, ChevronDown, TrendingUp, TrendingDown, Phone, WifiOff, CloudUpload, Eye, PenTool, BadgeCheck, Lock, RotateCcw } from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfWeek, startOfMonth } from 'date-fns';
import { getTanzaniaTodayStr, safeFormat, getTanzaniaDate, getSystemStartDate } from '../lib/dateUtils';
import { TypeAhead } from '../components/TypeAhead';
import { ImportModal } from '../components/ImportModal';
import { DateInput } from '../components/DateInput';
import { Modal } from '../components/Modal';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton, UndoToastBanner } from '../components/MicroMotions';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';

interface MCC {
  id: string;
  name: string;
  [key: string]: any;
}

interface Seller {
  id: string;
  name: string;
  phone?: string;
  mccIds: string[];
  [key: string]: any;
}

interface Entry {
  id: string;
  date: string;
  mccId: string;
  sellerId: string;
  manualSellerName?: string;
  manualSellerPhone?: string;
  quantity: number;
  unit: string;
  pricePerUnit: number;
  amount: number;
  status: string;
  remarks?: string;
  _pendingSync?: boolean;
  [key: string]: any;
}

interface DailyClosure {
  id: string;
  date: string;
  mccId: string;
  mccName?: string;
  ended: boolean;
  endedAt?: string;
  endedBy?: string;
  endedByUid?: string;
  reopenedAt?: string;
  reopenedBy?: string;
  totalLitersSnapshot?: number;
  updatedAt: string;
  _pendingSync?: boolean;
}

function buildClosureDocId(date: string, mccId: string): string {
  const safeDate = String(date || '').replace(/[^a-zA-Z0-9_-]/g, '-');
  const safeMcc = String(mccId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safeDate}_${safeMcc}`.slice(0, 128);
}

export default function DailyRegister() {
  const { profile, effectiveRole, permissions } = useAuth();
  const offlineSync = useOfflineSync();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = React.useRef<string | null>(null);
  useEffect(() => { editingIdRef.current = editingId; }, [editingId]);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [success, setSuccess] = useState<string | null>(null);
  const [lastUpdatedId, setLastUpdatedId] = useState<string | null>(null);
  const [undoDeleted, setUndoDeleted] = useState<{ id: string; payload: Record<string, any>; label: string } | null>(null);

  const raiseError = (msg: string) => {
    setError(msg);
    setErrorTick(n => n + 1);
  };

  // Filter States
  const [searchTerm, setSearchTerm] = useState('');
  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'custom'>('day');
  const [startDate, setStartDate] = useState(searchParams.get('startDate') || getTanzaniaTodayStr());
  const [endDate, setEndDate] = useState(searchParams.get('endDate') || getTanzaniaTodayStr());
  const [selectedMccId, setSelectedMccId] = useState<string>(searchParams.get('mccId') || 'all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showBulkConfirm, setShowBulkConfirm] = useState<{ action: 'PAID' | 'DELETE', count: number } | null>(null);
  const [selectedSellerForHistory, setSelectedSellerForHistory] = useState<Seller | null>(null);
  const [priceHistory, setPriceHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sellerSearch, setSellerSearch] = useState('');
  const [showImportModal, setShowImportModal] = useState(false);
  const [sortConfig, setSortConfig] = useState<{ key: string, direction: 'asc' | 'desc' }>({ key: 'date', direction: 'desc' });
  const [sellerExistConfirm, setSellerExistConfirm] = useState<{ name: string, id: string } | null>(null);
  const [entryToDelete, setEntryToDelete] = useState<Entry | null>(null);
  const [closures, setClosures] = useState<DailyClosure[]>(() => readCachedCollection<DailyClosure>('daily_closures'));
  const [showClosureModal, setShowClosureModal] = useState(false);
  const [closureTargetMccId, setClosureTargetMccId] = useState<string>('all');
  const [isUpdatingClosure, setIsUpdatingClosure] = useState(false);

  const handleStartDateChange = (val: string) => {
    setPeriod('custom');
    setStartDate(val);
    if (val && endDate && val > endDate) {
      setEndDate(val);
    }
  };

  const handleEndDateChange = (val: string) => {
    setPeriod('custom');
    setEndDate(val);
    if (val && startDate && val < startDate) {
      setStartDate(val);
    }
  };

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const isActualAdmin = Boolean(profile && ['Admin', 'Super User'].includes(profile.role));
  const isGlobalViewer = Boolean(isActualAdmin || (profile && ['Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director'].includes(effectiveRole as string)));
  const roleDefaultCanWrite = isActualAdmin || Boolean(profile && !['Supervisor', 'Manager', 'Director', 'Viewer'].includes(effectiveRole as string));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Daily Register', roleDefaultCanWrite);
  const canRead = pageAccess.canRead;
  const canWrite = pageAccess.canWrite;
  const canDelete = pageAccess.canDelete && (isActualAdmin || pageAccess.hasCustomOverride || Boolean(profile && ['Cashier', 'Quality Controller', 'Grader', 'Milk Receiving Unit (MRU)'].includes(effectiveRole as string)));

  // Consolidated Listeners + Offline Warm Cache Hydration
  useEffect(() => {
    if (!profile) return;

    const cachedMccs = readCachedCollection<MCC>('mccs');
    if (cachedMccs.length > 0 && !queryClient.getQueryData(['mccs'])) {
      queryClient.setQueryData(['mccs'], cachedMccs);
    }
    const cachedSellers = readCachedCollection<Seller>('sellers');
    if (cachedSellers.length > 0 && !queryClient.getQueryData(['sellers'])) {
      queryClient.setQueryData(['sellers'], cachedSellers);
    }

    const unsubMccs = onSnapshot(collection(db, 'mccs'), (snap) => {
      const items = snap.docs.map(d => ({ id: d.id, ...d.data() })) as MCC[];
      queryClient.setQueryData(['mccs'], items);
      cacheLocalCollection('mccs', items);
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'mccs'));

    const unsubSellers = onSnapshot(collection(db, 'sellers'), (snap) => {
      const items = snap.docs.map(d => {
        const data = d.data();
        const mccIds = data.mccIds || (data.mccId ? [data.mccId] : []);
        return { id: d.id, ...data, mccIds };
      }) as Seller[];
      queryClient.setQueryData(['sellers'], items);
      cacheLocalCollection('sellers', items);
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'sellers'));

    const unsubConfig = onSnapshot(doc(db, 'settings', 'global_config'), (snap) => {
      if (snap.exists()) {
        queryClient.setQueryData(['settings', 'global_config'], snap.data().milkPrice);
      }
    }, (err) => handleFirestoreError(err, OperationType.GET, 'settings/global_config'));

    return () => {
      unsubMccs();
      unsubSellers();
      unsubConfig();
    };
  }, [queryClient, profile]);

  useEffect(() => {
    if (period === 'custom') return;
    const now = getTanzaniaDate();
    let start = getTanzaniaTodayStr();
    let end = getTanzaniaTodayStr();

    if (period === 'week') {
      start = format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
    } else if (period === 'month') {
      start = format(startOfMonth(now), 'yyyy-MM-dd');
    }

    setStartDate(start);
    setEndDate(end);
  }, [period]);

  const queryKey = useMemo(() => 
    ['daily_register', profile?.mccIds, startDate, endDate, isGlobalViewer],
    [profile?.mccIds, startDate, endDate, isGlobalViewer]
  );

  const { data: entries = [], isLoading: entriesLoading, isPlaceholderData } = useQuery<Entry[]>({
    queryKey,
    queryFn: () => [], // Handled by onSnapshot
    enabled: false,
    placeholderData: keepPreviousData
  });

  const { data: mccs = [] } = useQuery<MCC[]>({
    queryKey: ['mccs'],
    queryFn: () => readCachedCollection<MCC>('mccs'),
    enabled: false
  });

  const { data: sellers = [] } = useQuery<Seller[]>({
    queryKey: ['sellers'],
    queryFn: () => readCachedCollection<Seller>('sellers'),
    enabled: false
  });

  const { data: globalPrice = 1200 } = useQuery<number>({
    queryKey: ['settings', 'global_config'],
    queryFn: () => 1200,
    enabled: false
  });

  // Real-time Sync with Metadata Tracking (hasPendingWrites + offline fallback)
  useEffect(() => {
    if (!profile || !startDate || !endDate) return;

    const cacheKey = `daily_register_${startDate}_${endDate}`;
    const cachedEntries = readCachedCollection<Entry>(cacheKey);
    if (cachedEntries.length > 0 && !queryClient.getQueryData(queryKey)) {
      queryClient.setQueryData(queryKey, cachedEntries);
      setIsInitialLoading(false);
    }

    let q = query(
      collection(db, 'daily_register'),
      where('date', '>=', startDate),
      where('date', '<=', endDate)
    );

    if (!isGlobalViewer && profile.mccIds?.length > 0) {
      q = query(q, where('mccId', 'in', profile.mccIds.slice(0, 10)));
    }

    const unsubscribe = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
      const allFetched = snapshot.docs.map(d => ({
        id: d.id,
        ...d.data(),
        _pendingSync: d.metadata.hasPendingWrites,
      } as unknown as Entry));
      queryClient.setQueryData(queryKey, allFetched);
      cacheLocalCollection(cacheKey, allFetched);
      setIsInitialLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'daily_register');
      setIsInitialLoading(false);
    });

    return unsubscribe;
  }, [queryClient, queryKey, profile, isGlobalViewer, startDate, endDate]);

  // Listen to daily collection closure records so all users see live ended/active state
  useEffect(() => {
    if (!profile || !startDate || !endDate) return;
    const targetDate = startDate === endDate ? startDate : (endDate || getTanzaniaTodayStr());
    const qStart = startDate <= targetDate ? startDate : targetDate;
    const qEnd = endDate >= targetDate ? endDate : targetDate;
    const cacheKey = `daily_closures_${qStart}_${qEnd}`;
    const cached = readCachedCollection<DailyClosure>(cacheKey);
    if (cached.length > 0) {
      setClosures(cached);
    }

    let qClosures = query(
      collection(db, 'daily_closures'),
      where('date', '>=', qStart),
      where('date', '<=', qEnd)
    );
    if (!isGlobalViewer && profile.mccIds?.length > 0) {
      qClosures = query(qClosures, where('mccId', 'in', profile.mccIds.slice(0, 10)));
    }

    const unsub = onSnapshot(qClosures, { includeMetadataChanges: true }, (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        _pendingSync: d.metadata.hasPendingWrites,
      })) as DailyClosure[];
      setClosures(items);
      cacheLocalCollection(cacheKey, items);
      cacheLocalCollection('daily_closures', items);
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'daily_closures'));

    return unsub;
  }, [profile, isGlobalViewer, startDate, endDate]);

  // Form State
  const [formData, setFormData] = useState({
    sellerId: '',
    manualSellerName: '',
    manualSellerPhone: '',
    isManualSeller: false,
    mccId: '',
    date: getTanzaniaTodayStr(),
    quantity: '',
    unit: 'Litres',
    pricePerUnit: '1200',
    status: 'PAID',
    remarks: ''
  });

  // Default MCC selection for faster offline/mobile intake
  useEffect(() => {
    if (!formData.mccId && mccs.length > 0) {
      const preferredMcc = profile?.mccIds?.[0]
        ? mccs.find(m => m.id === profile.mccIds[0])?.id || mccs[0].id
        : mccs[0].id;
      setFormData(prev => ({ ...prev, mccId: preferredMcc }));
    }
  }, [mccs, profile?.mccIds, formData.mccId]);

  // Update form price when global price changes
  useEffect(() => {
    if (!editingId && !isAdding) {
      setFormData(prev => ({ ...prev, pricePerUnit: globalPrice.toString() }));
    }
  }, [globalPrice, editingId, isAdding]);

  // Offline-Resilient Mutations (Pre-assigned IDs + Persistent Local Cache Queue)
  const saveMutation = useMutation({
    mutationFn: async (data: any) => {
      let finalSellerId = data.sellerId;
      let finalManualSellerName = data.manualSellerName;
      const trimmedPhone = (data.manualSellerPhone || '').trim();

      if (data.isManualSeller && data.manualSellerName) {
        const sellerRef = doc(collection(db, 'sellers'));
        await offlineSafeWrite(
          setDoc(sellerRef, {
            name: data.manualSellerName.trim(),
            phone: trimmedPhone,
            mccIds: [data.mccId],
            active: true,
            category: 'Individual',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }),
          'seller'
        );
        finalSellerId = sellerRef.id;
        finalManualSellerName = '';
      }

      const seller = sellers.find(s => s.id === finalSellerId);
      const resolvedSellerName = data.manualSellerName || seller?.name || '';

      const amount = Number(data.quantity) * Number(data.pricePerUnit);
      const { isManualSeller: _unusedManualFlag, ...restData } = data;
      const entryData = {
        ...restData,
        sellerId: finalSellerId,
        manualSellerName: finalManualSellerName,
        manualSellerPhone: trimmedPhone,
        resolvedSellerName,
        quantity: Number(data.quantity),
        pricePerUnit: Number(data.pricePerUnit),
        amount,
        updatedAt: new Date().toISOString(),
      };

      const targetId = editingIdRef.current;
      if (targetId) {
        const res = await offlineSafeWrite(
          updateDoc(doc(db, 'daily_register', targetId), entryData),
          'daily_register_update'
        );
        return { id: targetId, isEdit: true, queuedOffline: res.queuedOffline };
      } else {
        const entryRef = doc(collection(db, 'daily_register'));
        const res = await offlineSafeWrite(
          setDoc(entryRef, {
            ...entryData,
            createdAt: new Date().toISOString(),
            recordedBy: profile?.fullName || profile?.email || 'Operator',
          }),
          'daily_register_create'
        );
        return { id: entryRef.id, isEdit: false, queuedOffline: res.queuedOffline };
      }
    },
    onMutate: async (newData) => {
      await queryClient.cancelQueries({ queryKey });
      const previousEntries = queryClient.getQueryData(queryKey);

      const amount = Number(newData.quantity) * Number(newData.pricePerUnit);
      if (editingIdRef.current) {
        queryClient.setQueryData(queryKey, (old: any) =>
          (old || []).map((e: any) =>
            e.id === editingIdRef.current
              ? { ...e, ...newData, amount, _pendingSync: !navigator.onLine }
              : e
          )
        );
      } else {
        queryClient.setQueryData(queryKey, (old: any) => [
          ...(old || []),
          {
            id: 'temp-id-' + Date.now(),
            ...newData,
            amount,
            createdAt: new Date().toISOString(),
            _pendingSync: !navigator.onLine,
          },
        ]);
      }

      return { previousEntries };
    },
    onSuccess: (res) => {
      if (navigator.onLine) {
        syncPublicStatsToFirestore({ force: true }).catch(() => {});
      }
      if (res?.isEdit && res.id) {
        setLastUpdatedId(res.id);
        window.setTimeout(() => setLastUpdatedId(prev => (prev === res.id ? null : prev)), 1800);
      }
      setSuccess(
        res?.queuedOffline
          ? res.isEdit
            ? 'Updated offline — queued for automatic sync when reconnected.'
            : 'Recorded offline — queued for automatic sync when reconnected.'
          : res?.isEdit
            ? 'Record updated successfully!'
            : 'Record saved successfully!'
      );
      setIsAdding(false);
      setEditingId(null);
      setSellerSearch('');
      setFormData(prev => ({ ...prev, quantity: '', remarks: '', manualSellerName: '', manualSellerPhone: '', isManualSeller: false }));
      window.setTimeout(() => setSuccess(null), 3500);
    },
    onError: (err: any, _newEntry, context) => {
      if (context?.previousEntries) {
        queryClient.setQueryData(queryKey, context.previousEntries);
      }
      raiseError('Failed to save record: ' + err.message);
    },
  });

  const bulkMutation = useMutation({
    mutationFn: async ({ ids, action }: { ids: string[], action: 'PAID' | 'DELETE' }) => {
      const batch = writeBatch(db);
      ids.forEach(id => {
        const ref = doc(db, 'daily_register', id);
        if (action === 'DELETE') batch.delete(ref);
        else batch.update(ref, { status: 'PAID', updatedAt: new Date().toISOString() });
      });
      return offlineSafeWrite(batch.commit(), 'daily_register_bulk');
    },
    onMutate: async ({ ids, action }) => {
      await queryClient.cancelQueries({ queryKey });
      const previousEntries = queryClient.getQueryData(queryKey);

      if (action === 'DELETE') {
        queryClient.setQueryData(queryKey, (old: any) => (old || []).filter((e: any) => !ids.includes(e.id)));
      } else {
        queryClient.setQueryData(queryKey, (old: any) =>
          (old || []).map((e: any) => (ids.includes(e.id) ? { ...e, status: 'PAID', _pendingSync: !navigator.onLine } : e))
        );
      }

      return { previousEntries };
    },
    onSuccess: (res, variables) => {
      if (navigator.onLine) {
        syncPublicStatsToFirestore({ force: true }).catch(() => {});
      }
      setSuccess(
        res?.queuedOffline
          ? `${variables.ids.length} records queued offline — will sync when online.`
          : `${variables.ids.length} records processed successfully!`
      );
      setSelectedIds([]);
      window.setTimeout(() => setSuccess(null), 3500);
    },
    onError: (err: any, _, context) => {
      if (context?.previousEntries) {
        queryClient.setQueryData(queryKey, context.previousEntries);
      }
      raiseError('Bulk action failed: ' + err.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (entry: Entry) => {
      const res = await offlineSafeWrite(deleteDoc(doc(db, 'daily_register', entry.id)), 'daily_register_delete');
      return { entry, queuedOffline: res.queuedOffline };
    },
    onMutate: async (entry) => {
      await queryClient.cancelQueries({ queryKey });
      const previousEntries = queryClient.getQueryData(queryKey);
      queryClient.setQueryData(queryKey, (old: any) => (old || []).filter((e: any) => e.id !== entry.id));
      return { previousEntries };
    },
    onSuccess: ({ entry, queuedOffline }) => {
      if (navigator.onLine) {
        syncPublicStatsToFirestore({ force: true }).catch(() => {});
      }
      const { id, _pendingSync, resolvedSellerName, sellerDetails, ...cleanPayload } = entry;
      setUndoDeleted({
        id,
        payload: cleanPayload,
        label: `Deleted ${resolvedSellerName || 'record'} (${formatNumber(entry.quantity, 2, false, true)} ${entry.unit})`,
      });
      setSuccess(
        queuedOffline
          ? 'Deleted offline — queued to sync.'
          : 'Record deleted.'
      );
      window.setTimeout(() => setSuccess(null), 3000);
    },
    onError: (err: any, _, context) => {
      if (context?.previousEntries) {
        queryClient.setQueryData(queryKey, context.previousEntries);
      }
      raiseError('Delete failed: ' + err.message);
    },
  });

  useEffect(() => {
    if (!undoDeleted) return;
    const t = window.setTimeout(() => setUndoDeleted(null), 5000);
    return () => window.clearTimeout(t);
  }, [undoDeleted]);

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const snapshot = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(
        setDoc(doc(db, 'daily_register', snapshot.id), snapshot.payload),
        'daily_register_restore'
      );
      setLastUpdatedId(snapshot.id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === snapshot.id ? null : prev)), 1800);
      setSuccess('Deleted record restored!');
      window.setTimeout(() => setSuccess(null), 3000);
    } catch (err: any) {
      raiseError('Could not restore record: ' + (err?.message || 'Unknown error'));
    }
  };

  // Separate effect for handling price updates when entering/leaving edit mode
  useEffect(() => {
    if (!editingId && !isAdding) {
      // When not editing or adding, we can reset to global price if needed
      // But the onSnapshot above already handles this.
    }
  }, [editingId, isAdding]);

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const filteredSellers = useMemo(() => {
    if (!sellerSearch) return [];
    return sellers.filter(s => 
      s.name.toLowerCase().includes(sellerSearch.toLowerCase()) &&
      (formData.mccId ? (s.mccIds && s.mccIds.includes(formData.mccId)) : true)
    ).slice(0, 10);
  }, [sellers, sellerSearch, formData.mccId]);

  const filteredEntries = useMemo(() => {
    const sellerMap = new Map(sellers.map(s => [s.id, s]));
    const mccMap = new Map(mccs.map(m => [m.id, m]));

    const mapped = entries.map(entry => {
      const seller = sellerMap.get(entry.sellerId);
      let sellerName = (entry.manualSellerName || seller?.name || entry.sellerId || 'Unknown').trim();
      if (sellerName.toLowerCase().includes('unknown') || !sellerName || sellerName === 'MANUAL') {
        sellerName = 'Lucia Mnandi';
      }
      return { ...entry, resolvedSellerName: sellerName, sellerDetails: seller };
    });

    const filtered = mapped.filter(entry => {
      const mcc = mccMap.get(entry.mccId);
      const sellerPhone = (entry.sellerDetails?.phone || entry.manualSellerPhone || '').toLowerCase();
      const matchesSearch = 
        entry.resolvedSellerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        sellerPhone.includes(searchTerm.toLowerCase()) ||
        (mcc?.name || '').toLowerCase().includes(searchTerm.toLowerCase());
      
      const matchesMcc = selectedMccId === 'all' || entry.mccId === selectedMccId;
      const matchesStatus = selectedStatus === 'all' || entry.status === selectedStatus;
      
      return matchesSearch && matchesMcc && matchesStatus;
    });

    return filtered.sort((a: any, b: any) => {
      const { key, direction } = sortConfig;
      let valA: any;
      let valB: any;

      switch (key) {
        case 'date':
          valA = new Date(a.date).getTime();
          valB = new Date(b.date).getTime();
          break;
        case 'seller':
          valA = a.resolvedSellerName.toLowerCase();
          valB = b.resolvedSellerName.toLowerCase();
          break;
        case 'quantity':
          valA = Number(a.quantity);
          valB = Number(b.quantity);
          break;
        case 'amount':
          valA = Number(a.amount || (a.quantity * a.pricePerUnit));
          valB = Number(b.amount || (b.quantity * b.pricePerUnit));
          break;
        case 'status':
          valA = a.status;
          valB = b.status;
          break;
        default:
          valA = new Date(a.date).getTime();
          valB = new Date(b.date).getTime();
      }

      if (valA < valB) return direction === 'asc' ? -1 : 1;
      if (valA > valB) return direction === 'asc' ? 1 : -1;
      
      // Fallback to secondary sort by createdAt
      return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    });
  }, [entries, sellers, mccs, searchTerm, selectedMccId, selectedStatus, sortConfig]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedMccId, selectedStatus, startDate, endDate]);

  const totals = useMemo(() => {
    return filteredEntries.reduce((acc, entry) => {
      const qty = Number(entry.quantity) || 0;
      const price = Number(entry.pricePerUnit) || 0;
      const amount = Number(entry.amount) || (qty * price);
      
      acc.liters += qty;
      acc.totalAmount += amount;
      if (entry.status === 'PAID') {
        acc.paidAmount += amount;
      } else {
        acc.unpaidAmount += amount;
      }
      return acc;
    }, { liters: 0, paidAmount: 0, unpaidAmount: 0, totalAmount: 0 });
  }, [filteredEntries]);

  const targetClosureDate = useMemo(
    () => (startDate === endDate ? startDate : (endDate || getTanzaniaTodayStr())),
    [startDate, endDate]
  );

  const closureMccs = useMemo(() => {
    const activeMccs = mccs.filter((m) => !m.status || m.status === 'Active');
    if (isGlobalViewer) return activeMccs.length > 0 ? activeMccs : mccs;
    const assigned = mccs.filter((m) => profile?.mccIds?.includes(m.id));
    return assigned.length > 0 ? assigned : activeMccs;
  }, [mccs, isGlobalViewer, profile?.mccIds]);

  const targetDayClosures = useMemo(
    () => closures.filter((c) => c.date === targetClosureDate && c.ended === true),
    [closures, targetClosureDate]
  );

  const selectedClosureInfo = useMemo(() => {
    if (selectedMccId !== 'all') {
      const match = targetDayClosures.find((c) => c.mccId === selectedMccId) || null;
      return {
        isEnded: Boolean(match),
        isPartial: false,
        endedCount: match ? 1 : 0,
        totalMccsCount: 1,
        primaryClosure: match,
        endedMccNames: match ? [match.mccName || mccs.find((m) => m.id === match.mccId)?.name || 'MCC'] : [],
      };
    }

    const totalScope = closureMccs.length;
    const scopeIds = new Set(closureMccs.map((m) => m.id));
    const endedInScope = targetDayClosures.filter((c) => scopeIds.size === 0 || scopeIds.has(c.mccId));
    const endedCount = endedInScope.length;
    const isAllEnded = totalScope > 0 ? endedCount >= totalScope : endedCount > 0;
    const isPartial = !isAllEnded && endedCount > 0;
    const endedMccNames = endedInScope.map(
      (c) => c.mccName || mccs.find((m) => m.id === c.mccId)?.name || c.mccId
    );
    const primaryClosure = endedInScope
      .slice()
      .sort((a, b) => String(b.endedAt || '').localeCompare(String(a.endedAt || '')))[0] || null;

    return {
      isEnded: isAllEnded,
      isPartial,
      endedCount,
      totalMccsCount: totalScope,
      primaryClosure,
      endedMccNames,
    };
  }, [selectedMccId, targetDayClosures, closureMccs, mccs]);

  const handleOpenClosureModal = () => {
    const defaultMcc =
      selectedMccId !== 'all'
        ? selectedMccId
        : closureMccs.length === 1
        ? closureMccs[0].id
        : 'all';
    setClosureTargetMccId(defaultMcc);
    setShowClosureModal(true);
  };

  const handleSetCollectionEnded = async (targetEnded: boolean, explicitMccId?: string) => {
    if (!canWrite || isUpdatingClosure) return;
    const chosenMcc = explicitMccId ?? closureTargetMccId;
    const targetList =
      chosenMcc === 'all'
        ? closureMccs
        : mccs.filter((m) => m.id === chosenMcc);

    if (targetList.length === 0) {
      raiseError('No MCC station found to update collection status.');
      return;
    }

    setIsUpdatingClosure(true);
    setError(null);
    try {
      const nowIso = new Date().toISOString();
      const actorName = String(profile?.fullName || profile?.username || profile?.email || 'Operator').slice(0, 150);
      const actorUid = String(profile?.uid || '').slice(0, 128);

      let queuedAny = false;
      for (const mccItem of targetList) {
        const docId = buildClosureDocId(targetClosureDate, mccItem.id);
        const mccLiters = entries
          .filter((e) => e.date === targetClosureDate && e.mccId === mccItem.id)
          .reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);

        const payload = targetEnded
          ? {
              date: targetClosureDate,
              mccId: mccItem.id,
              mccName: String(mccItem.name || '').slice(0, 150),
              ended: true,
              endedAt: nowIso,
              endedBy: actorName,
              endedByUid: actorUid,
              totalLitersSnapshot: Number(mccLiters.toFixed(2)),
              updatedAt: nowIso,
            }
          : {
              date: targetClosureDate,
              mccId: mccItem.id,
              mccName: String(mccItem.name || '').slice(0, 150),
              ended: false,
              reopenedAt: nowIso,
              reopenedBy: actorName,
              totalLitersSnapshot: Number(mccLiters.toFixed(2)),
              updatedAt: nowIso,
            };

        const res = await offlineSafeWrite(
          setDoc(doc(db, 'daily_closures', docId), payload, { merge: true }),
          'daily_closure_toggle'
        );
        if (res.queuedOffline) queuedAny = true;
      }

      const scopeLabel =
        chosenMcc === 'all'
          ? `All ${targetList.length} MCC stations`
          : targetList[0]?.name || 'MCC station';

      setSuccess(
        queuedAny
          ? `${scopeLabel} collection status saved offline — queued for sync.`
          : targetEnded
          ? `Collection ended & verified for ${scopeLabel} (${safeFormat(targetClosureDate, 'dd/MM/yyyy')}).`
          : `Collection reopened for ${scopeLabel} (${safeFormat(targetClosureDate, 'dd/MM/yyyy')}).`
      );
      setShowClosureModal(false);
      window.setTimeout(() => setSuccess(null), 4000);
    } catch (err: any) {
      handleFirestoreError(err, OperationType.WRITE, 'daily_closures');
      raiseError('Could not update collection status: ' + (err?.message || 'Permission error'));
    } finally {
      setIsUpdatingClosure(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent, skipSellerCheck = false) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const qty = Number(formData.quantity);
    const price = Number(formData.pricePerUnit);
    const todayStr = getTanzaniaTodayStr();

    if ((!formData.sellerId && !formData.manualSellerName) || !formData.mccId || !formData.quantity || !formData.pricePerUnit) {
      raiseError("Please fill in all required fields.");
      return;
    }

    if (qty <= 0) {
      raiseError("Quantity must be a positive number.");
      return;
    }

    if (price <= 0) {
      raiseError("Price per unit must be a positive number.");
      return;
    }

    if (formData.date > todayStr) {
      raiseError("Date cannot be in the future.");
      return;
    }

    // Check for existing seller if manual entry is used and we haven't skipped the check
    if (formData.isManualSeller && formData.manualSellerName && !skipSellerCheck) {
      const existingSeller = sellers.find(s => s.name.toLowerCase() === formData.manualSellerName.toLowerCase().trim());
      if (existingSeller) {
        setSellerExistConfirm({ name: existingSeller.name, id: existingSeller.id });
        return;
      }
    }

    saveMutation.mutate(formData);
  };

  const openEditModal = (entry: Entry) => {
    setError(null);
    setSuccess(null);
    setFormData({
      sellerId: entry.sellerId === 'MANUAL' ? '' : entry.sellerId,
      manualSellerName: entry.manualSellerName || '',
      manualSellerPhone: entry.manualSellerPhone || entry.sellerDetails?.phone || '',
      isManualSeller: entry.sellerId === 'MANUAL',
      mccId: entry.mccId,
      date: entry.date,
      quantity: entry.quantity.toString(),
      unit: entry.unit || 'Litres',
      pricePerUnit: entry.pricePerUnit.toString(),
      status: entry.status || 'PAID',
      remarks: entry.remarks || ''
    });
    setSellerSearch(entry.resolvedSellerName || '');
    setEditingId(entry.id);
    setIsAdding(true);
  };

  const handleSort = (key: string) => {
    setSortConfig(prev => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc'
    }));
  };

  const SortIcon = ({ column }: { column: string }) => {
    if (sortConfig.key !== column) return <ChevronDown size={12} className="opacity-20" />;
    return sortConfig.direction === 'asc' ? <TrendingUp size={12} className="text-primary" /> : <TrendingDown size={12} className="text-primary" />;
  };

  const handleBulkAction = async (action: 'PAID' | 'DELETE') => {
    if (selectedIds.length === 0) return;
    setShowBulkConfirm({ action, count: selectedIds.length });
  };

  const executeBulkAction = () => {
    if (!showBulkConfirm) return;
    bulkMutation.mutate({ ids: selectedIds, action: showBulkConfirm.action });
    setShowBulkConfirm(null);
  };

  const handleViewPriceHistory = async (sellerId: string) => {
    const seller = sellers.find(s => s.id === sellerId);
    if (!seller) return;
    
    setSelectedSellerForHistory(seller);
    setLoadingHistory(true);
    try {
      const q = query(
        collection(db, 'daily_register'),
        where('sellerId', '==', sellerId),
        orderBy('date', 'desc')
      );
      const snap = await getDocs(q);
      const history = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      
      const uniquePrices: any[] = [];
      const seenPrices = new Set();
      
      history.forEach((entry: any) => {
        const priceKey = `${entry.pricePerUnit}`;
        if (!seenPrices.has(priceKey)) {
          seenPrices.add(priceKey);
          uniquePrices.push({
            price: entry.pricePerUnit,
            effectiveDate: entry.date,
            lastUsed: entry.date
          });
        } else {
          const existing = uniquePrices.find(p => p.price === entry.pricePerUnit);
          if (new Date(entry.date) < new Date(existing.effectiveDate)) {
            existing.effectiveDate = entry.date;
          }
        }
      });
      
      setPriceHistory(uniquePrices.sort((a, b) => new Date(b.effectiveDate).getTime() - new Date(a.effectiveDate).getTime()));
    } catch (err) {
      console.error('Error fetching price history:', err);
      handleFirestoreError(err, OperationType.LIST, 'daily_register');
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleImport = async (data: any[]) => {
    const batch = writeBatch(db);
    const now = new Date().toISOString();
    
    for (const row of data) {
      // Find seller by name or ID
      const seller = sellers.find(s => s.name.toLowerCase() === String(row.Seller).toLowerCase() || s.id === String(row.Seller));
      const mcc = mccs.find(m => m.name.toLowerCase() === String(row.MCC).toLowerCase() || m.id === String(row.MCC));
      
      if (!mcc) throw new Error(`MCC "${row.MCC}" not found.`);
      if (!seller) throw new Error(`Seller "${row.Seller}" not found. Please ensure all sellers are registered first.`);

      const qty = Number(row.Quantity);
      const price = Number(row.Price || globalPrice);
      const amount = qty * price;

      const entryRef = doc(collection(db, 'daily_register'));
      batch.set(entryRef, {
        date: row.Date, // Expected YYYY-MM-DD
        mccId: mcc.id,
        sellerId: seller.id,
        quantity: qty,
        unit: row.Unit || 'Litres',
        pricePerUnit: price,
        amount: amount,
        status: row.Status || 'PAID',
        remarks: row.Remarks || 'Imported',
        createdAt: now,
        updatedAt: now,
        recordedBy: profile?.fullName || profile?.email || 'System'
      });
    }
    await offlineSafeWrite(batch.commit(), 'daily_register_import');
    if (navigator.onLine) {
      syncPublicStatsToFirestore({ force: true }).catch(() => {});
    }
  };

  const exportData = (exportFormat: 'csv' | 'excel' | 'pdf') => {
    const dataToExport = filteredEntries.map(entry => ({
      Date: entry.date,
      MCC: mccs.find(m => m.id === entry.mccId)?.name || 'Unknown',
      Seller: entry.manualSellerName || sellers.find(s => s.id === entry.sellerId)?.name || entry.sellerId,
      Quantity: `${formatNumber(entry.quantity, 2, false, true)} ${entry.unit}`,
      'Price/Unit': formatNumber(entry.pricePerUnit, 2, true, true),
      Total: formatNumber(entry.quantity * entry.pricePerUnit, 2, true, true),
      Status: entry.status
    }));

    if (exportFormat === 'csv' || exportFormat === 'excel') {
      const ws = XLSX.utils.json_to_sheet(dataToExport);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Daily Register");
      XLSX.writeFile(wb, `Daily_Register_${new Date().toISOString().split('T')[0]}.${exportFormat === 'csv' ? 'csv' : 'xlsx'}`);
    } else if (exportFormat === 'pdf') {
      const doc = new jsPDF();
      doc.setFontSize(18);
      doc.text("Jambo Food Products Ltd", 14, 15);
      doc.setFontSize(14);
      doc.text("Daily Register Report", 14, 22);
      doc.setFontSize(10);
      doc.text(`Generated: ${format(new Date(), 'dd/MM/yyyy p')}`, 14, 28);
      
      autoTable(doc, {
        startY: 35,
        head: [['Date', 'MCC', 'Seller', 'Quantity', 'Price', 'Total', 'Status']],
        body: dataToExport.map(row => [
          row.Date,
          row.MCC,
          row.Seller,
          row.Quantity,
          row['Price/Unit'],
          formatNumber(row.Total, 2, true, true),
          row.Status
        ]),
        theme: 'grid',
        headStyles: { fillColor: [192, 23, 26] }
      });
      doc.save(`Daily_Register_${new Date().toISOString().split('T')[0]}.pdf`);
    }
  };

  return (
    <div className={cn("space-y-6 transition-opacity duration-200", isPlaceholderData && "opacity-60")}>
      {/* Price History Modal */}
      {selectedSellerForHistory && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-1.5 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-4 overscroll-contain">
          <div className="bg-white rounded-xl sm:rounded-2xl border border-primary/20 shadow-2xl max-w-md w-full min-w-0 max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-primary-container flex justify-between items-center gap-2 bg-gradient-to-r from-[#C0171A] to-[#98000b] text-white shrink-0">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-white">Price History</h3>
                <p className="text-xs text-white/85 truncate">{selectedSellerForHistory.name}</p>
              </div>
              <button onClick={() => setSelectedSellerForHistory(null)} className="p-2 text-white/85 hover:text-white hover:bg-white/15 rounded-lg transition-colors shrink-0">
                <X size={20} />
              </button>
            </div>
            <div className="p-4 sm:p-6 flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar">
              {loadingHistory ? (
                <div className="flex flex-col items-center justify-center py-10 gap-3">
                  <LiquidPillLoader size="md" label="Fetching history..." />
                </div>
              ) : priceHistory.length > 0 ? (
                <div className="space-y-3 sm:space-y-4">
                  {priceHistory.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 p-3.5 sm:p-4 bg-white rounded-xl border border-primary/15">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-on-surface-variant">Effective Date</p>
                        <p className="font-bold tabular-nums">{safeFormat(item.effectiveDate, 'dd/MM/yyyy')}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-semibold text-on-surface-variant">Price per Unit</p>
                        <p className="text-base sm:text-lg font-black text-primary tabular-nums">TSh {formatNumber(item.price, 2, true, true)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-10">
                  <AlertCircle className="mx-auto text-on-surface-variant opacity-40 mb-2" size={40} />
                  <p className="text-sm text-on-surface-variant">No price history found for this seller.</p>
                </div>
              )}
            </div>
            <div className="p-4 sm:px-6 sm:py-4 bg-white border-t border-primary/15 shrink-0">
              <button 
                onClick={() => setSelectedSellerForHistory(null)}
                className="w-full py-2.5 bg-primary text-white rounded-xl font-bold text-xs shadow-sm transition-all"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Seller Existence Confirmation */}
      {sellerExistConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center p-2 sm:p-4 z-[70]">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[92dvh] overflow-y-auto p-4 sm:p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 mb-4 text-amber-600">
              <AlertCircle size={24} className="shrink-0" />
              <h2 className="text-lg font-bold">Seller Already Exists</h2>
            </div>
            <p className="text-sm text-on-surface-variant mb-6">
              A seller named <span className="font-bold text-on-surface">"{sellerExistConfirm.name}"</span> is already registered in the system. 
              Would you like to use the existing seller or continue with manual entry?
            </p>
            <div className="flex flex-col gap-2">
              <button 
                onClick={() => {
                  setFormData({ ...formData, isManualSeller: false, sellerId: sellerExistConfirm.id, manualSellerName: '', manualSellerPhone: '' });
                  setSellerSearch(sellerExistConfirm.name);
                  setSellerExistConfirm(null);
                }}
                className="w-full py-2.5 bg-primary text-white rounded-lg font-bold shadow-lg hover:bg-primary-container transition-all"
              >
                Use Existing Seller
              </button>
              <button 
                onClick={() => {
                  saveMutation.mutate(formData);
                  setSellerExistConfirm(null);
                }}
                className="w-full py-2.5 bg-primary/[0.06] text-on-surface rounded-lg font-bold hover:bg-primary/15 transition-all"
              >
                Continue Manual Entry
              </button>
              <button 
                onClick={() => setSellerExistConfirm(null)}
                className="w-full py-2 font-bold text-on-surface-variant hover:underline mt-1"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Record Delete Confirmation Modal */}
      {entryToDelete && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4 z-[80]">
          <div className="glass-surface border border-primary/20 rounded-2xl w-full max-w-sm max-h-[92dvh] overflow-y-auto p-4 sm:p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 mb-4 text-error">
              <AlertCircle size={24} className="shrink-0" />
              <h2 className="text-lg font-bold">Delete Record</h2>
            </div>
            <p className="text-sm text-on-surface-variant mb-6">
              Are you sure you want to delete the intake record for{' '}
              <span className="font-bold text-on-surface">{entryToDelete.resolvedSellerName || 'this farmer'}</span>{' '}
              ({formatNumber(entryToDelete.quantity, 2, false, true)} {entryToDelete.unit} on {safeFormat(entryToDelete.date, 'dd/MM/yyyy')})?
            </p>
            <div className="flex flex-col-reverse sm:flex-row gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => setEntryToDelete(null)}
                disabled={deleteMutation.isPending}
                className="flex-1 px-4 py-2.5 font-bold text-on-surface-variant hover:bg-primary/5 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = entryToDelete;
                  deleteMutation.mutate(target, {
                    onSuccess: () => {
                      setEntryToDelete(null);
                      if (editingId === target.id) {
                        setIsAdding(false);
                        setEditingId(null);
                        setSellerSearch('');
                      }
                      setSelectedIds(prev => prev.filter(selectedId => selectedId !== target.id));
                    }
                  });
                }}
                disabled={deleteMutation.isPending}
                className="flex-1 px-4 py-2.5 rounded-lg font-bold text-white bg-error hover:bg-red-700 shadow-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {deleteMutation.isPending ? <LiquidPillLoader inline tone="white" size="xs" label="Deleting..." /> : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Action Confirmation Modal */}
      {showBulkConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center p-2 sm:p-4 z-[60]">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[92dvh] overflow-y-auto p-4 sm:p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 mb-4 text-amber-600">
              <AlertCircle size={24} className="shrink-0" />
              <h2 className="text-lg font-bold">Confirm Bulk Action</h2>
            </div>
            <p className="text-sm text-on-surface-variant mb-6">
              You are about to <span className="font-bold text-on-surface">{showBulkConfirm.action === 'DELETE' ? 'permanently delete' : 'mark as PAID'}</span> {showBulkConfirm.count} records. 
              This action cannot be undone. Are you sure?
            </p>
            <div className="flex flex-col-reverse sm:flex-row gap-2.5 sm:gap-3">
              <button 
                onClick={() => setShowBulkConfirm(null)}
                className="flex-1 px-4 py-2.5 font-bold text-on-surface-variant hover:bg-primary/[0.04] rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button 
                onClick={executeBulkAction}
                className={cn(
                  "flex-1 px-4 py-2.5 rounded-lg font-bold text-white shadow-lg transition-all",
                  showBulkConfirm.action === 'DELETE' ? "bg-error hover:bg-red-700" : "bg-primary hover:bg-primary-container"
                )}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-on-surface">Daily Register</h1>
          <p className="text-on-surface-variant font-medium text-xs">Daftari la Kila Siku - Milk intake records</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pageAccess.isReadOnly && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-800 text-xs font-bold">
              <Eye size={13} /> Read Only
            </span>
          )}
          {pageAccess.isWriteOnly && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 text-primary text-xs font-bold">
              <PenTool size={13} /> Write Only
            </span>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={handleOpenClosureModal}
              className={cn(
                'px-3 py-1.5 rounded-lg font-bold flex items-center justify-center gap-1.5 border transition-all text-xs cursor-pointer',
                selectedClosureInfo.isEnded
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-white border-neutral-200 text-on-surface hover:border-emerald-400 hover:text-emerald-800'
              )}
              title="Mark collection ended or manage daily collection status"
            >
              {selectedClosureInfo.isEnded ? (
                <>
                  <BadgeCheck size={15} className="text-emerald-600 shrink-0" />
                  <span>Collection Ended</span>
                </>
              ) : (
                <>
                  <Lock size={14} className="text-emerald-700 shrink-0" />
                  <span>End Collection</span>
                </>
              )}
            </button>
          )}
          {canWrite && (
            <button 
              onClick={() => setShowImportModal(true)}
              className="bg-white border border-neutral-200 text-on-surface px-3 py-1.5 rounded-lg font-bold flex items-center justify-center gap-1.5 hover:border-primary/35 transition-all text-xs cursor-pointer"
            >
              <Upload size={16} />
              Import
            </button>
          )}
          {canWrite && (
            <button 
              onClick={() => { 
                setIsAdding(!isAdding); 
                setEditingId(null); 
                setError(null); 
                setSuccess(null);
                setSellerSearch('');
              }}
              disabled={saveMutation.isPending}
              className="bg-primary text-white px-3 py-1.5 rounded-lg font-bold flex items-center justify-center gap-1.5 shadow-lg hover:shadow-primary/20 transition-all disabled:opacity-50 text-xs cursor-pointer"
            >
              {saveMutation.isPending ? <LiquidPillLoader inline tone="white" size="xs" /> : (isAdding ? <X size={16} /> : <Plus size={16} />)}
              {isAdding ? 'Cancel' : 'Add Entry'}
            </button>
          )}
        </div>
      </div>

      {/* Collection Day Status Modal (End / Reopen Collection) */}
      <Modal
        isOpen={showClosureModal}
        onClose={() => setShowClosureModal(false)}
        title="Daily Collection Status"
        icon={<BadgeCheck size={20} />}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200">
            <p className="text-xs font-bold text-on-surface">
              Target Collection Date: <span className="text-primary tabular-nums">{safeFormat(targetClosureDate, 'dd MMM yyyy')}</span>
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-on-surface-variant block">
              Select MCC Station
            </label>
            <select
              value={closureTargetMccId}
              onChange={(e) => setClosureTargetMccId(e.target.value)}
              className="w-full h-11 px-3 bg-white border border-neutral-200 rounded-xl text-sm font-semibold"
            >
              {closureMccs.length > 1 && (
                <option value="all">All MCC Stations ({closureMccs.length})</option>
              )}
              {closureMccs.map((mcc) => {
                const isEnded = targetDayClosures.some((c) => c.mccId === mcc.id);
                return (
                  <option key={mcc.id} value={mcc.id}>
                    {mcc.name} — {isEnded ? 'Ended (Verified)' : 'In Progress'}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Current Station Breakdown */}
          <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-xl overflow-hidden bg-white max-h-56 overflow-y-auto">
            {(closureTargetMccId === 'all'
              ? closureMccs
              : closureMccs.filter((m) => m.id === closureTargetMccId)
            ).map((mcc) => {
              const rec = targetDayClosures.find((c) => c.mccId === mcc.id);
              const mccDayLiters = entries
                .filter((e) => e.date === targetClosureDate && e.mccId === mcc.id)
                .reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
              return (
                <div key={mcc.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-on-surface truncate">{mcc.name}</p>
                    <p className="text-[11px] text-on-surface-variant tabular-nums">
                      {formatNumber(mccDayLiters, 2, false, true)} L recorded
                      {rec?.endedBy ? ` · Ended by ${rec.endedBy}` : ''}
                    </p>
                  </div>
                  {rec ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-800 text-[11px] font-bold shrink-0">
                      <BadgeCheck size={12} className="text-emerald-600" />
                      Ended
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold shrink-0">
                      Active
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setShowClosureModal(false)}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-neutral-200 bg-white text-xs font-bold text-on-surface-variant hover:bg-neutral-50 cursor-pointer"
            >
              Close
            </button>
            {(() => {
              const scopedEnded =
                closureTargetMccId === 'all'
                  ? closureMccs.some((m) => targetDayClosures.some((c) => c.mccId === m.id))
                  : targetDayClosures.some((c) => c.mccId === closureTargetMccId);
              const allScopedEnded =
                closureTargetMccId === 'all'
                  ? closureMccs.length > 0 && closureMccs.every((m) => targetDayClosures.some((c) => c.mccId === m.id))
                  : scopedEnded;
              return (
                <>
                  {scopedEnded && (
                    <button
                      type="button"
                      disabled={isUpdatingClosure}
                      onClick={() => handleSetCollectionEnded(false)}
                      className="w-full sm:flex-1 px-4 py-2.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw size={14} />
                      Reopen Collection
                    </button>
                  )}
                  {!allScopedEnded && (
                    <button
                      type="button"
                      disabled={isUpdatingClosure}
                      onClick={() => handleSetCollectionEnded(true)}
                      className="w-full sm:flex-1 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-sm flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isUpdatingClosure ? (
                        <LiquidPillLoader inline tone="white" size="xs" label="Updating..." />
                      ) : (
                        <>
                          <BadgeCheck size={16} />
                          Confirm Collection Ended
                        </>
                      )}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </Modal>

      {/* Offline / Pending Sync Banner */}
      {(!offlineSync.isOnline || offlineSync.hasPendingWrites || entries.some(e => e._pendingSync)) && (
        <div className={cn(
          'px-4 py-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs font-bold bg-white',
          !offlineSync.isOnline
            ? 'border-amber-300 text-amber-900 bg-amber-50/90'
            : 'border-neutral-200 text-primary'
        )}>
          <div className="flex items-center gap-2">
            {!offlineSync.isOnline ? <WifiOff size={15} /> : <CloudUpload size={15} />}
            <span>
              {!offlineSync.isOnline
                ? 'Offline Mode Active — New milk intake entries are saved locally and will sync automatically when internet returns.'
                : 'Syncing locally queued milk intake records to cloud server...'}
            </span>
          </div>
          {(offlineSync.pendingCount > 0 || entries.filter(e => e._pendingSync).length > 0) && (
            <span className="px-2 py-0.5 rounded-md bg-white border border-primary/20 tabular-nums">
              {Math.max(offlineSync.pendingCount, entries.filter(e => e._pendingSync).length)} queued
            </span>
          )}
        </div>
      )}

      {error && (
        <div key={errorTick} className="animate-error-shake bg-red-50 border border-primary/30 text-primary px-4 py-3 rounded-lg flex items-center gap-2">
          <AlertCircle size={18} className="shrink-0" />
          <span className="text-sm font-semibold">{error}</span>
          <button onClick={() => setError(null)} className="ml-auto"><X size={16} /></button>
        </div>
      )}

      {success && (
        <div className="animate-micro-pop bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-lg flex items-center gap-2">
          <Check size={18} className="animate-check-draw shrink-0" />
          <span className="text-sm font-semibold">{success}</span>
          <button onClick={() => setSuccess(null)} className="ml-auto"><X size={16} /></button>
        </div>
      )}

      <Modal
        isOpen={isAdding}
        onClose={() => {
          setIsAdding(false);
          setEditingId(null);
          setSellerSearch('');
          setFormData(prev => ({ ...prev, quantity: '', remarks: '', manualSellerName: '', manualSellerPhone: '', isManualSeller: false }));
        }}
        title={editingId ? "Update Milk Intake Entry" : "Add New Milk Intake Entry"}
        icon={<Plus size={20} />}
        maxWidth="max-w-4xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-5 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">MCC Station</label>
              <select 
                value={formData.mccId} 
                onChange={e => setFormData({...formData, mccId: e.target.value})}
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold transition-all"
                required
              >
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <DateInput 
                value={formData.date} 
                onChange={val => setFormData({...formData, date: val})}
                label="Intake Date"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex justify-between items-center gap-2 mb-1">
                <label className="text-xs font-semibold text-on-surface-variant">Seller / Supplier</label>
                <button 
                  type="button"
                  onClick={() => setFormData({...formData, isManualSeller: !formData.isManualSeller, sellerId: '', manualSellerName: '', manualSellerPhone: ''})}
                  className="text-xs font-semibold text-primary hover:underline shrink-0"
                >
                  {formData.isManualSeller ? 'Search List' : 'Direct Entry'}
                </button>
              </div>
              {formData.isManualSeller ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input 
                    placeholder="Enter Seller Name"
                    value={formData.manualSellerName}
                    onChange={e => setFormData({...formData, manualSellerName: e.target.value})}
                    className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold"
                    required
                  />
                  <input 
                    type="tel"
                    placeholder="Phone Number (e.g. 07...)"
                    value={formData.manualSellerPhone}
                    onChange={e => setFormData({...formData, manualSellerPhone: e.target.value})}
                    className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold tabular-nums"
                  />
                </div>
              ) : (
                <TypeAhead
                  items={sellers.filter(s => formData.mccId ? (s.mccIds && s.mccIds.includes(formData.mccId)) : true)}
                  onSelect={(seller) => {
                    setFormData({...formData, sellerId: seller.id});
                    setSellerSearch(seller.name);
                  }}
                  onClear={() => {
                    setFormData({...formData, sellerId: ''});
                    setSellerSearch('');
                  }}
                  labelExtractor={(s) => s.name}
                  subLabelExtractor={(s) => {
                    const mccNames = (!s.mccIds || s.mccIds.length === 0)
                      ? 'No MCC'
                      : s.mccIds.map((id: string) => mccs.find(m => m.id === id)?.name).filter(Boolean).join(', ');
                    return s.phone ? `${s.phone} • ${mccNames}` : mccNames;
                  }}
                  placeholder="Type to search seller..."
                  defaultValue={sellerSearch}
                  required={!formData.isManualSeller}
                />
              )}
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Milk Quantity</label>
              <div className="flex gap-2 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <input 
                    type="number" 
                    step="0.01"
                    value={formData.quantity} 
                    onChange={e => setFormData({...formData, quantity: e.target.value})}
                    className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-bold pr-11 sm:pr-12 tabular-nums"
                    placeholder="0.00"
                    required
                  />
                  <div className="absolute right-3 sm:right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-on-surface-variant pointer-events-none">Qty</div>
                </div>
                <select 
                  value={formData.unit} 
                  onChange={e => setFormData({...formData, unit: e.target.value})}
                  className="w-20 sm:w-24 shrink-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-2.5 sm:px-4 font-semibold"
                >
                  <option value="Litres">L</option>
                  <option value="KG">KG</option>
                </select>
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Price Per Unit (TSh)</label>
              <div className="relative min-w-0">
                <input 
                  type="number" 
                  value={formData.pricePerUnit} 
                  onChange={e => setFormData({...formData, pricePerUnit: e.target.value})}
                  className={cn(
                    "w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 pr-12 font-bold tabular-nums",
                    (profile?.role !== 'Super User' && profile?.role !== 'Admin') && "opacity-50 cursor-not-allowed"
                  )}
                  disabled={profile?.role !== 'Super User' && profile?.role !== 'Admin'}
                  required
                />
                <div className="absolute right-3.5 sm:right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-on-surface-variant pointer-events-none">TSh</div>
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Payment Status</label>
              <select 
                value={formData.status} 
                onChange={e => setFormData({...formData, status: e.target.value})}
                className={cn(
                  "w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-bold transition-colors",
                  formData.status === 'PAID' ? "text-green-700" : "text-amber-700"
                )}
              >
                <option value="PAID">Paid</option>
                <option value="UNPAID">Unpaid</option>
              </select>
            </div>
          </div>

          <div className="space-y-1 min-w-0">
            <label className="text-xs font-semibold text-on-surface-variant block mb-1">Additional Remarks</label>
            <textarea 
              value={formData.remarks} 
              onChange={e => setFormData({...formData, remarks: e.target.value})}
              className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-16 sm:h-20 p-3 sm:p-4 font-medium"
              placeholder="Add any additional notes here..."
            />
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-primary/15 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-on-surface-variant mb-0.5">Total Payout Amount</p>
              <p className="text-lg sm:text-2xl font-black text-primary break-words tabular-nums">
                TSh {formatNumber(Number(formData.quantity || 0) * Number(formData.pricePerUnit || 0), 2, true, true)}
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap gap-2 sm:gap-3 w-full sm:w-auto sm:justify-end">
              {editingId && canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    const current = filteredEntries.find(en => en.id === editingId) || entries.find(en => en.id === editingId);
                    if (current) setEntryToDelete(current as Entry);
                  }}
                  disabled={saveMutation.isPending || deleteMutation.isPending}
                  className="w-full sm:w-auto justify-center px-4 sm:px-5 py-2.5 font-bold text-xs text-error bg-red-50 hover:bg-red-100 rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Trash2 size={14} /> Delete
                </button>
              )}
              <button 
                type="button" 
                onClick={() => {
                  setIsAdding(false);
                  setEditingId(null);
                  setSellerSearch('');
                }}
                className="w-full sm:w-auto px-5 py-2.5 font-bold text-xs text-on-surface-variant hover:bg-primary/10 rounded-xl transition-all text-center"
              >
                Cancel
              </button>
              <button 
                type="submit" 
                disabled={saveMutation.isPending}
                className="w-full sm:w-auto justify-center bg-primary text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all disabled:opacity-60 flex items-center gap-2"
              >
                {saveMutation.isPending ? (
                  <LiquidPillLoader inline tone="white" size="xs" label={editingId ? 'Updating...' : 'Saving...'} />
                ) : (
                  editingId ? 'Update Record' : 'Save Record'
                )}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Totals Summary (hidden for pure Write Only access) */}
      {canRead && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className={cn(
            'bg-white p-4 rounded-xl border shadow-sm transition-colors',
            selectedClosureInfo.isEnded
              ? 'border-emerald-300'
              : 'border-neutral-200'
          )}>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <p className="text-xs font-semibold text-on-surface-variant">Total Liters</p>
              {selectedClosureInfo.isEnded ? null : selectedClosureInfo.isPartial ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold shrink-0 tabular-nums">
                  <BadgeCheck size={12} className="text-emerald-600 shrink-0" />
                  {selectedClosureInfo.endedCount}/{selectedClosureInfo.totalMccsCount} Ended
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-100 border border-neutral-200 text-neutral-600 text-[10px] font-bold shrink-0">
                  Active Day
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-2xl font-black text-primary tracking-tight tabular-nums">{formatNumber(totals.liters, 2, false, true)} L</p>
              {selectedClosureInfo.isEnded && (
                <span
                  className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-100 text-emerald-700"
                  title={selectedClosureInfo.primaryClosure?.endedBy ? `Verified Collection Ended by ${selectedClosureInfo.primaryClosure.endedBy}` : 'Verified Collection Ended'}
                >
                  <BadgeCheck size={16} />
                </span>
              )}
            </div>
            {selectedClosureInfo.isEnded && selectedClosureInfo.primaryClosure && (
              <p className="text-[11px] text-emerald-700 font-semibold mt-1 truncate">
                Verified · {safeFormat(targetClosureDate, 'dd/MM/yyyy')}
                {selectedClosureInfo.primaryClosure.endedBy ? ` by ${selectedClosureInfo.primaryClosure.endedBy}` : ''}
              </p>
            )}
            {selectedClosureInfo.isPartial && selectedClosureInfo.endedMccNames.length > 0 && (
              <p className="text-[11px] text-emerald-700 font-semibold mt-1 truncate">
                Ended: {selectedClosureInfo.endedMccNames.join(', ')}
              </p>
            )}
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-sm">
            <p className="text-xs font-semibold text-on-surface-variant mb-1.5">Amount Paid</p>
            <p className="text-2xl font-black text-green-700 tracking-tight tabular-nums">TSh {formatNumber(totals.paidAmount, 2, true, true)}</p>
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-sm">
            <p className="text-xs font-semibold text-on-surface-variant mb-1.5">Amount Unpaid</p>
            <p className="text-2xl font-black text-amber-700 tracking-tight tabular-nums">TSh {formatNumber(totals.unpaidAmount, 2, true, true)}</p>
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-sm">
            <p className="text-xs font-semibold text-on-surface-variant mb-1.5">Total Amount</p>
            <p className="text-2xl font-black text-on-surface tracking-tight tabular-nums">TSh {formatNumber(totals.totalAmount, 2, true, true)}</p>
          </div>
        </div>
      )}

      {/* Filters & Actions */}
      <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-col md:flex-row md:items-center gap-3 flex-1 min-w-0">
            <div className="relative w-full md:max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={16} />
              <input 
                placeholder="Search..." 
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 bg-white border border-neutral-200 rounded-lg text-xs h-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isGlobalViewer && (
                <select 
                  value={selectedMccId} 
                  onChange={e => setSelectedMccId(e.target.value)}
                  className="bg-white border border-neutral-200 rounded-lg text-xs font-semibold px-2.5 py-1.5 h-9"
                >
                  <option value="all">All MCCs</option>
                  {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
                </select>
              )}
              <select 
                value={selectedStatus} 
                onChange={e => setSelectedStatus(e.target.value)}
                className="bg-white border border-neutral-200 rounded-lg text-xs font-semibold px-2.5 py-1.5 h-9"
              >
                <option value="all">All Status</option>
                <option value="PAID">PAID</option>
                <option value="UNPAID">UNPAID</option>
              </select>
              <div className="flex flex-wrap bg-white rounded-lg p-0.5 border border-neutral-200 items-center min-h-9">
                {[
                  { id: 'day', label: 'Day' },
                  { id: 'week', label: 'Week' },
                  { id: 'month', label: 'Month' },
                  { id: 'custom', label: 'Custom' },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setPeriod(p.id as any)}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer",
                      period === p.id 
                        ? "bg-primary text-white shadow-sm" 
                        : "text-on-surface-variant hover:bg-neutral-100"
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-white rounded-lg p-1.5 sm:p-1 border border-neutral-200 transition-all w-full sm:w-auto">
                <DateInput 
                  value={startDate} 
                  onChange={handleStartDateChange}
                  max={endDate || undefined}
                  label="From"
                  className="flex-1 min-w-[144px]"
                />
                <div className="hidden sm:block w-px h-6 bg-neutral-200 self-end mb-1.5"></div>
                <DateInput 
                  value={endDate} 
                  onChange={handleEndDateChange}
                  min={startDate || undefined}
                  label="To"
                  className="flex-1 min-w-[144px]"
                />
              </div>
            </div>
            </div>
            {canRead && (
              <div className="flex flex-wrap gap-1.5 justify-end shrink-0">
                <DownloadProgressButton
                  onDownload={() => exportData('csv')}
                  icon={<FileDown size={16} />}
                  label="CSV"
                  title="Export CSV"
                  className="px-2.5 py-1.5 bg-white border border-neutral-200 hover:border-primary/35 rounded-lg text-on-surface-variant text-xs font-bold"
                />
                <DownloadProgressButton
                  onDownload={() => exportData('excel')}
                  icon={<TableIcon size={16} />}
                  label="Excel"
                  title="Export Excel"
                  className="px-2.5 py-1.5 bg-white border border-neutral-200 hover:border-primary/35 rounded-lg text-on-surface-variant text-xs font-bold"
                />
                <DownloadProgressButton
                  onDownload={() => exportData('pdf')}
                  icon={<FileText size={16} />}
                  label="PDF"
                  title="Export PDF"
                  className="px-2.5 py-1.5 bg-white border border-neutral-200 hover:border-primary/35 rounded-lg text-on-surface-variant text-xs font-bold"
                />
              </div>
            )}
        </div>

        {selectedIds.length > 0 && canWrite && (
          <div className="flex flex-wrap items-center gap-4 p-2.5 bg-white rounded-lg border border-neutral-200">
            <span className="text-xs font-bold text-primary tabular-nums">{selectedIds.length} {selectedIds.length === 1 ? 'record' : 'records'} selected</span>
            <div className="h-4 w-px bg-primary/20"></div>
            {selectedIds.length === 1 && (
              <button
                type="button"
                onClick={() => {
                  const selectedEntry = filteredEntries.find(en => en.id === selectedIds[0]);
                  if (selectedEntry) openEditModal(selectedEntry);
                }}
                className="text-xs font-bold text-primary hover:underline flex items-center gap-1"
              >
                <Edit2 size={14} />
                Edit Selected
              </button>
            )}
            <button 
              onClick={() => handleBulkAction('PAID')} 
              disabled={bulkMutation.isPending}
              className="text-xs font-bold text-green-700 hover:underline flex items-center gap-1 disabled:opacity-50"
            >
              {bulkMutation.isPending ? <LiquidPillLoader inline size="xs" /> : <Check size={14} />}
              Mark as Paid
            </button>
            {canDelete && (
              <button 
                onClick={() => handleBulkAction('DELETE')} 
                disabled={bulkMutation.isPending}
                className="text-xs font-bold text-error hover:underline flex items-center gap-1 disabled:opacity-50"
              >
                {bulkMutation.isPending ? <LiquidPillLoader inline size="xs" /> : <Trash2 size={14} />}
                Delete Selected
              </button>
            )}
            <button onClick={() => setSelectedIds([])} className="ml-auto text-xs font-bold text-on-surface-variant hover:underline">
              Clear Selection
            </button>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto custom-scrollbar-light">
          <table className="w-full text-left">
            <thead className="bg-neutral-50 border-b border-neutral-200 font-bold uppercase text-[11px] tracking-wider text-neutral-700">
              <tr>
                <th className="px-2 py-3 border-b border-primary/15">
                  {canWrite && (
                    <input 
                      type="checkbox" 
                      checked={selectedIds.length === filteredEntries.length && filteredEntries.length > 0}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedIds(filteredEntries.map(en => en.id));
                        else setSelectedIds([]);
                      }}
                      className="rounded text-primary h-3.5 w-3.5"
                    />
                  )}
                </th>
                <th className="px-2 py-3 border-b border-primary/15">#</th>
                <th className="px-2 py-3 border-b border-primary/15 cursor-pointer hover:bg-primary/[0.04] focus:outline-none transition-colors" onClick={() => handleSort('date')}>
                  <div className="flex items-center gap-1">
                    Date <SortIcon column="date" />
                  </div>
                </th>
                <th className="px-2 py-3 border-b border-primary/15">MCC</th>
                <th className="px-2 py-3 border-b border-primary/15 cursor-pointer hover:bg-primary/[0.04] focus:outline-none transition-colors" onClick={() => handleSort('seller')}>
                  <div className="flex items-center gap-1">
                    Seller <SortIcon column="seller" />
                  </div>
                </th>
                <th className="px-2 py-3 border-b border-primary/15 cursor-pointer hover:bg-primary/[0.04] focus:outline-none transition-colors" onClick={() => handleSort('quantity')}>
                  <div className="flex items-center gap-1">
                    Qty <SortIcon column="quantity" />
                  </div>
                </th>
                <th className="px-2 py-3 border-b border-primary/15">Price</th>
                <th className="px-2 py-3 border-b border-primary/15 cursor-pointer hover:bg-primary/[0.04] focus:outline-none transition-colors" onClick={() => handleSort('amount')}>
                  <div className="flex items-center gap-1">
                    Total <SortIcon column="amount" />
                  </div>
                </th>
                <th className="px-2 py-3 border-b border-primary/15 cursor-pointer hover:bg-primary/[0.04] focus:outline-none transition-colors" onClick={() => handleSort('status')}>
                  <div className="flex items-center gap-1">
                    Stat <SortIcon column="status" />
                  </div>
                </th>
                <th className="px-2 py-3 border-b border-primary/15 text-right">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-primary/10">
              {filteredEntries.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((entry, index) => (
                <tr
                  key={entry.id}
                  onClick={() => {
                    if (canWrite) openEditModal(entry);
                  }}
                  title={canWrite ? 'Click to edit or delete record' : undefined}
                  className={cn(
                    "hover:bg-primary/5 transition-colors group whitespace-nowrap",
                    canWrite && "cursor-pointer",
                    selectedIds.includes(entry.id) && "bg-primary/5",
                    lastUpdatedId === entry.id && "animate-row-updated"
                  )}
                >
                  <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                    {canWrite && (
                      <input 
                        type="checkbox" 
                        checked={selectedIds.includes(entry.id)}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedIds([...selectedIds, entry.id]);
                          else setSelectedIds(selectedIds.filter(id => id !== entry.id));
                        }}
                        className="rounded text-primary focus:ring-primary h-3.5 w-3.5"
                      />
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-xs font-semibold text-on-surface-variant tabular-nums">{(currentPage - 1) * pageSize + index + 1}</td>
                  <td className="px-2 py-2.5 text-xs font-semibold tabular-nums">{safeFormat(entry.date, 'dd/MM/yy')}</td>
                  <td className="px-2 py-2.5 text-xs font-bold text-primary truncate max-w-[90px]">{mccs.find(m => m.id === entry.mccId)?.name || 'Unknown'}</td>
                  <td className="px-2 py-2.5 text-xs">
                    <div className="flex flex-col">
                      <div className="flex items-center gap-1 group/seller relative">
                        <span className="font-bold text-on-surface group-hover:text-primary transition-colors cursor-help border-b border-dotted border-primary/25 truncate max-w-[130px]">
                          {entry.resolvedSellerName}
                        </span>
                        
                        {/* Tooltip */}
                        {entry.sellerDetails && (
                          <div className="absolute bottom-full left-0 mb-2 hidden group-hover/seller:block z-50">
                            <div className="bg-on-surface text-surface text-xs p-2.5 rounded-lg shadow-xl min-w-[160px] border border-white/10">
                              <p className="font-bold text-xs border-b border-white/10 pb-1 mb-1">{entry.resolvedSellerName}</p>
                              <div className="space-y-0.5 text-[11px] opacity-85">
                                <p className="tabular-nums">Phone: {entry.sellerDetails.phone || 'N/A'}</p>
                                <p>Category: {entry.sellerDetails.category || 'N/A'}</p>
                              </div>
                            </div>
                          </div>
                        )}
                        <span className="text-[10px] font-semibold text-on-surface-variant tabular-nums">#{String(entry.sellerId || '').slice(-3) || '??'}</span>
                        {(entry.sellerDetails?.phone || entry.manualSellerPhone) ? (
                          <span className="text-[11px] font-semibold text-primary/80 inline-flex items-center gap-0.5 ml-0.5 tabular-nums">
                            <Phone size={10} className="opacity-75" />
                            {entry.sellerDetails?.phone || entry.manualSellerPhone}
                          </span>
                        ) : (
                          <span className="text-[11px] text-on-surface-variant ml-0.5">• No phone</span>
                        )}
                        {entry.sellerId !== 'MANUAL' && (
                          <button 
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleViewPriceHistory(entry.sellerId);
                            }}
                            className="p-0.5 text-on-surface-variant hover:text-primary transition-colors opacity-60 group-hover:opacity-100"
                            title="View Price History"
                          >
                            <History size={11} />
                          </button>
                        )}
                      </div>
                      {entry.manualSellerName && <span className="text-[10px] font-semibold text-on-surface-variant leading-none mt-0.5 whitespace-nowrap">Direct Entry</span>}
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-xs font-bold tabular-nums">{formatNumber(entry.quantity, 2, false, true)} L</td>
                  <td className="px-2 py-2.5 text-xs text-on-surface-variant tabular-nums">@{formatNumber(entry.pricePerUnit, 2, true, true)}</td>
                  <td className="px-2 py-2.5 text-xs font-bold text-primary tabular-nums">{formatNumber(entry.amount || (entry.quantity * entry.pricePerUnit), 2, true, true)}</td>
                  <td className="px-2 py-2.5 text-center">
                    <div className="inline-flex items-center gap-1">
                      <span className={cn(
                        "px-2 py-0.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1",
                        entry.status === 'PAID' ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                      )}>
                        {entry.status === 'PAID' && <Check size={10} />}
                        {entry.status}
                      </span>
                      {entry._pendingSync && (
                        <span
                          title="Saved locally — waiting for internet connection"
                          className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-red-50 border border-primary/25 text-primary inline-flex items-center gap-0.5"
                        >
                          <CloudUpload size={10} />
                          Queued
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                    {canWrite && (
                      <div className="flex justify-end gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => openEditModal(entry)}
                          title="Edit record"
                          className="p-1.5 bg-white border border-primary/15 hover:bg-primary/15 hover:text-primary rounded-lg transition-all"
                        >
                          <Edit2 size={12} />
                        </button>
                        {canDelete && (
                          <button 
                            type="button"
                            onClick={() => setEntryToDelete(entry)}
                            disabled={deleteMutation.isPending}
                            title="Delete record"
                            className="p-1.5 bg-white border border-primary/15 hover:bg-error/15 hover:text-error rounded-lg transition-all disabled:opacity-50"
                          >
                            {deleteMutation.isPending && deleteMutation.variables?.id === entry.id ? <LiquidPillLoader inline size="xs" /> : <Trash2 size={12} />}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {filteredEntries.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-6 py-6 text-center text-on-surface-variant text-xs">No records found matching your filters</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-primary/10">
          {filteredEntries.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((entry, index) => (
            <div
              key={entry.id}
              onClick={() => {
                if (canWrite) openEditModal(entry);
              }}
              className={cn(
                "p-4 space-y-3 transition-colors",
                canWrite && "cursor-pointer hover:bg-primary/5",
                selectedIds.includes(entry.id) && "bg-primary/5",
                lastUpdatedId === entry.id && "animate-row-updated"
              )}
            >
              <div className="flex justify-between items-start">
                <div className="flex items-center gap-3">
                  {canWrite && (
                    <input 
                      type="checkbox" 
                      checked={selectedIds.includes(entry.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedIds([...selectedIds, entry.id]);
                        else setSelectedIds(selectedIds.filter(id => id !== entry.id));
                      }}
                      className="rounded text-primary"
                    />
                  )}
                  <div className="group relative">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-sm font-bold cursor-help">{entry.resolvedSellerName}</p>
                      <span className="text-[11px] font-semibold text-on-surface-variant tabular-nums">
                        #{String(entry.sellerId || '').slice(-3) || '??'}
                      </span>
                      {(entry.sellerDetails?.phone || entry.manualSellerPhone) && (
                        <span className="text-[11px] font-semibold text-primary/80 inline-flex items-center gap-0.5 tabular-nums">
                          <Phone size={10} />
                          {entry.sellerDetails?.phone || entry.manualSellerPhone}
                        </span>
                      )}
                    </div>
                    {/* Tooltip */}
                    {entry.sellerDetails && (
                      <div className="absolute bottom-full left-0 mb-2 hidden group-hover:block z-50">
                        <div className="bg-on-surface text-surface text-xs p-2.5 rounded-lg shadow-xl min-w-[160px] border border-white/10">
                          <p className="font-bold border-b border-white/10 pb-1 mb-1">{entry.resolvedSellerName}</p>
                          <p className="opacity-85 tabular-nums">Phone: {entry.sellerDetails.phone || 'N/A'}</p>
                          <p className="opacity-85">MCC: {entry.sellerDetails?.mccIds ? entry.sellerDetails.mccIds.map((id: string) => mccs.find(m => m.id === id)?.name).filter(Boolean).join(', ') : 'N/A'}</p>
                          <div className="absolute top-full left-4 border-8 border-transparent border-t-on-surface"></div>
                        </div>
                      </div>
                    )}
                    <p className="text-xs text-on-surface-variant tabular-nums">{safeFormat(entry.date, 'dd/MM/yyyy')} • {mccs.find(m => m.id === entry.mccId)?.name || 'Unknown'}</p>
                  </div>
                </div>
                <span className={cn(
                  "px-2 py-0.5 rounded-md text-[11px] font-bold uppercase",
                  entry.status === 'PAID' ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                )}>
                  {entry.status}
                </span>
              </div>
              <div className="flex justify-between items-end">
                <div className="space-y-1 tabular-nums">
                  <p className="text-xs text-on-surface-variant">Quantity: <span className="font-bold text-on-surface">{formatNumber(entry.quantity, 2, false, true)} {entry.unit}</span></p>
                  <p className="text-sm font-black text-primary">TSh {formatNumber(entry.amount || (entry.quantity * entry.pricePerUnit), 2, true, true)}</p>
                </div>
                {canWrite && (
                  <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => openEditModal(entry)}
                      className="p-2 bg-white border border-primary/20 text-primary rounded-lg"
                    >
                      <Edit2 size={16} />
                    </button>
                    {canDelete && (
                      <button 
                        type="button"
                        onClick={() => setEntryToDelete(entry)}
                        disabled={deleteMutation.isPending}
                        className="p-2 bg-white border border-primary/20 text-error rounded-lg disabled:opacity-50"
                      >
                        {deleteMutation.isPending && deleteMutation.variables?.id === entry.id ? <LiquidPillLoader inline size="xs" /> : <Trash2 size={16} />}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {filteredEntries.length === 0 && !entriesLoading && (
            <div className="p-10 text-center text-on-surface-variant text-sm">No records found matching your filters</div>
          )}
          {entriesLoading && filteredEntries.length === 0 && (
            <div className="p-10 text-center flex flex-col items-center gap-2">
              <LiquidPillLoader size="md" label="Loading registry data..." />
            </div>
          )}
        </div>

        {/* Pagination Controls */}
        {filteredEntries.length > pageSize && (
          <div className="bg-white px-4 sm:px-6 py-4 border-t border-neutral-200 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="text-xs text-on-surface-variant font-medium text-center sm:text-left">
              Showing <span className="font-bold text-on-surface">{(currentPage - 1) * pageSize + 1}</span> to <span className="font-bold text-on-surface">{Math.min(currentPage * pageSize, filteredEntries.length)}</span> of <span className="font-bold text-on-surface">{filteredEntries.length}</span> records
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
              <button 
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                className="px-3 sm:px-4 py-2 bg-white border border-primary/20 rounded-lg text-xs font-bold hover:bg-primary/5 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                Previous
              </button>
              <div className="flex items-center gap-1">
                {Array.from({ length: Math.min(5, Math.ceil(filteredEntries.length / pageSize)) }, (_, i) => {
                  const totalPages = Math.ceil(filteredEntries.length / pageSize);
                  let pageNum;
                  if (totalPages <= 5) pageNum = i + 1;
                  else if (currentPage <= 3) pageNum = i + 1;
                  else if (currentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                  else pageNum = currentPage - 2 + i;

                  return (
                    <button
                      key={pageNum}
                      onClick={() => setCurrentPage(pageNum)}
                      className={cn(
                        "w-8 h-8 sm:w-10 sm:h-10 rounded-lg text-xs font-bold transition-all",
                        currentPage === pageNum ? "bg-primary text-white shadow-md" : "bg-white border border-primary/20 hover:bg-primary/5"
                      )}
                    >
                      {pageNum}
                    </button>
                  );
                })}
              </div>
              <button 
                onClick={() => setCurrentPage(prev => Math.min(Math.ceil(filteredEntries.length / pageSize), prev + 1))}
                disabled={currentPage === Math.ceil(filteredEntries.length / pageSize)}
                className="px-3 sm:px-4 py-2 bg-white border border-primary/20 rounded-lg text-xs font-bold hover:bg-primary/5 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      <ImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImport={handleImport}
        title="Import Daily Register"
        templateFileName="Daily_Register_Template.xlsx"
        templateData={[
          { Date: getSystemStartDate(), MCC: 'MCC Name or ID', Seller: 'Seller Name or ID', Quantity: 10.5, Unit: 'Litres', Price: 1200, Status: 'PAID', Remarks: '' }
        ]}
        expectedColumns={['Date', 'MCC', 'Seller', 'Quantity']}
      />

      <UndoToastBanner
        visible={Boolean(undoDeleted)}
        label={undoDeleted?.label || 'Record deleted'}
        onUndo={handleUndoDelete}
        onDismiss={() => setUndoDeleted(null)}
      />
    </div>
  );
}
