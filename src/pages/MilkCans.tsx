import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, updateDoc, doc, deleteDoc, setDoc, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { Plus, Trash2, Edit2, X, Search, Filter, Milk, Package, History, Check, WifiOff, CloudUpload, AlertCircle, Eye, PenTool } from 'lucide-react';
import { cn } from '../lib/utils';
import { getTanzaniaTodayStr, safeFormat } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { TypeAhead } from '../components/TypeAhead';
import { Modal } from '../components/Modal';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { UndoToastBanner } from '../components/MicroMotions';

export default function MilkCans() {
  const { profile, effectiveRole, permissions } = useAuth();
  const offlineSync = useOfflineSync();
  const [records, setRecords] = useState<any[]>(() => readCachedCollection('milk_cans'));
  const [inventory, setInventory] = useState<any[]>(() => readCachedCollection('milk_can_inventory'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [sellers, setSellers] = useState<any[]>(() => readCachedCollection('sellers'));
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [isManagingInventory, setIsManagingInventory] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [mccFilter, setMccFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const handleStartDateChange = (val: string) => {
    setStartDate(val);
    if (val && endDate && val > endDate) {
      setEndDate(val);
    }
  };

  const handleEndDateChange = (val: string) => {
    setEndDate(val);
    if (val && startDate && val < startDate) {
      setStartDate(val);
    }
  };

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSavingRecord, setIsSavingRecord] = useState(false);
  const [inventoryMessage, setInventoryMessage] = useState<{type: 'success' | 'error', text: string} | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastUpdatedId, setLastUpdatedId] = useState<string | null>(null);
  const [undoDeleted, setUndoDeleted] = useState<{ id: string; payload: Record<string, any>; label: string } | null>(null);
  const hasCleanedUp = React.useRef(false);

  const raiseError = (msg: string) => {
    setActionError(msg);
    setErrorTick(n => n + 1);
  };

  const isActualAdmin = Boolean(profile && ['Admin', 'Super User'].includes(profile.role));
  const isGlobalViewer = Boolean(isActualAdmin || (profile && ['Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director', 'Viewer'].includes(effectiveRole as string)));
  const roleDefaultCanWrite = Boolean(isActualAdmin || (profile && ['Cashier', 'Quality Controller', 'Supervisor', 'Field Extension Officer'].includes(effectiveRole as string)));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Milk Cans', roleDefaultCanWrite);
  const canRead = pageAccess.canRead;
  const canWrite = pageAccess.canWrite;
  const canDelete = pageAccess.canDelete;

  const [formData, setFormData] = useState({
    mccId: '',
    sellerId: '',
    sellerName: '',
    phone: '',
    capacity: '30L',
    quantity: '1',
    dateIssued: getTanzaniaTodayStr(),
    status: 'Taken',
    remarks: ''
  });

  const [inventoryForm, setInventoryForm] = useState({
    mccId: '',
    capacity: '30L',
    totalQuantity: ''
  });

  // Offline status handled via useOfflineSync hook

  useEffect(() => {
    if (inventoryForm.mccId && inventoryForm.capacity) {
      const existing = inventory.find(i => i.mccId === inventoryForm.mccId && i.capacity === inventoryForm.capacity);
      if (existing) {
        setInventoryForm(prev => ({ ...prev, totalQuantity: existing.totalQuantity.toString() }));
      } else {
        setInventoryForm(prev => ({ ...prev, totalQuantity: '' }));
      }
    }
  }, [inventoryForm.mccId, inventoryForm.capacity, inventory.length > 0]); // Trigger when inventory first loads

  useEffect(() => {
    if (!profile) return;

    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
      if (list.length > 0) {
        if (!formData.mccId) setFormData(prev => ({ ...prev, mccId: list[0].id }));
        if (!inventoryForm.mccId) setInventoryForm(prev => ({ ...prev, mccId: list[0].id }));
      }
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    const unsubscribeSellers = onSnapshot(collection(db, 'sellers'), (snapshot) => {
      const list = snapshot.docs.map(doc => {
        const data = doc.data();
        const smccIds = data.mccIds || (data.mccId ? [data.mccId] : []);
        return { id: doc.id, ...data, mccIds: smccIds };
      });
      cacheLocalCollection('sellers', list);
      setSellers(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'sellers'));

    const unsubscribeInventory = onSnapshot(collection(db, 'milk_can_inventory'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('milk_can_inventory', list);
      setInventory(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'milk_can_inventory'));

    let constraints: any[] = [];
    const effectiveStart = startDate && endDate && startDate > endDate ? endDate : startDate;
    const effectiveEnd = startDate && endDate && endDate < startDate ? startDate : endDate;
    if (effectiveStart) constraints.push(where('dateIssued', '>=', effectiveStart));
    if (effectiveEnd) constraints.push(where('dateIssued', '<=', effectiveEnd));

    if (!isGlobalViewer) {
      if (profile.mccIds.length > 0) {
        constraints.push(where('mccId', 'in', profile.mccIds));
      } else {
        setRecords([]);
        setLoading(false);
        return;
      }
    }

    const q = query(collection(db, 'milk_cans'), ...constraints);

    let unsubscribeRecords = () => {};
    unsubscribeRecords = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
      const list = snapshot.docs.map(d => ({
        id: d.id,
        ...d.data(),
        _pendingSync: d.metadata.hasPendingWrites
      }));
      cacheLocalCollection('milk_cans', list);
      setRecords(list);
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'milk_cans'));

    return () => {
      unsubscribeMccs();
      unsubscribeSellers();
      unsubscribeInventory();
      unsubscribeRecords();
    };
  }, [profile, startDate, endDate]);

  // One-time cleanup for Sam Mahega from the entire system
  useEffect(() => {
    if (!profile || mccs.length === 0 || hasCleanedUp.current || !navigator.onLine) return;

    const performCleanup = async () => {
      hasCleanedUp.current = true;
      const namesToDelete = ['Sam Mahega', 'Sama Mahega'];
      
      for (const name of namesToDelete) {
        // 1. Delete from milk_cans
        const cansQuery = query(collection(db, 'milk_cans'), where('sellerName', '==', name));
        const cansSnap = await getDocs(cansQuery);
        for (const d of cansSnap.docs) {
          const data = d.data();
          await deleteDoc(doc(db, 'milk_cans', d.id));
          // Update inventory after deletion
          const remaining = records.filter(r => r.id !== d.id);
          await updateInventoryAvailable(data.mccId, data.capacity, remaining);
        }

        // 2. Delete from sellers
        const sellersQuery = query(collection(db, 'sellers'), where('name', '==', name));
        const sellersSnap = await getDocs(sellersQuery);
        for (const d of sellersSnap.docs) {
          await deleteDoc(doc(db, 'sellers', d.id));
        }

        // 3. Delete from daily_register
        const registerQuery = query(collection(db, 'daily_register'), where('sellerName', '==', name));
        const registerSnap = await getDocs(registerQuery);
        for (const d of registerSnap.docs) {
          await deleteDoc(doc(db, 'daily_register', d.id));
        }

        // 4. Delete from rejects
        const rejectsQuery = query(collection(db, 'rejects'), where('sellerName', '==', name));
        const rejectsSnap = await getDocs(rejectsQuery);
        for (const d of rejectsSnap.docs) {
          await deleteDoc(doc(db, 'rejects', d.id));
        }

        // 5. Delete from expenses (if he was a recipient)
        const expensesQuery = query(collection(db, 'expenses'), where('recipient', '==', name));
        const expensesSnap = await getDocs(expensesQuery);
        for (const d of expensesSnap.docs) {
          await deleteDoc(doc(db, 'expenses', d.id));
        }
      }

      // 6. Specific Mariwanda 30L inventory fix (as requested previously)
      const mariwandaMcc = mccs.find(m => m.name.includes('Mariwanda'));
      if (mariwandaMcc) {
        const invDocId = `${mariwandaMcc.id}_30L`;
        const mccRecords = records.filter(r => r.mccId === mariwandaMcc.id && r.capacity === '30L' && !namesToDelete.includes(r.sellerName));
        const taken = mccRecords.filter(r => r.status === 'Taken').reduce((sum, r) => sum + Number(r.quantity), 0);
        const returned = mccRecords.filter(r => r.status === 'Returned').reduce((sum, r) => sum + Number(r.quantity), 0);
        const netIssued = taken - returned;
        
        await setDoc(doc(db, 'milk_can_inventory', invDocId), {
          mccId: mariwandaMcc.id,
          capacity: '30L',
          totalQuantity: 2,
          availableQuantity: 2 - netIssued,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
    };

    performCleanup();
  }, [mccs, profile]);

  const handleSellerChange = (sellerId: string) => {
    const seller = sellers.find(s => s.id === sellerId);
    if (seller) {
      setFormData({
        ...formData,
        sellerId,
        sellerName: seller.name,
        phone: seller.phone || ''
      });
    } else {
      setFormData({
        ...formData,
        sellerId: '',
        sellerName: '',
        phone: ''
      });
    }
  };

  const updateInventoryAvailable = async (mccId: string, capacity: string, currentRecords?: any[]) => {
    if (!mccId || !capacity) return;
    
    // Use provided records or state records
    const sourceRecords = currentRecords || records;
    
    // Calculate available quantity
    const mccRecords = sourceRecords.filter(r => r.mccId === mccId && r.capacity === capacity);
    const taken = mccRecords.filter(r => r.status === 'Taken').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
    const returned = mccRecords.filter(r => r.status === 'Returned').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
    const netIssued = taken - returned;
    
    const invDocId = `${mccId}_${capacity}`;
    const invRef = doc(db, 'milk_can_inventory', invDocId);
    
    try {
      const invSnap = await getDocs(query(collection(db, 'milk_can_inventory'), where('mccId', '==', mccId), where('capacity', '==', capacity)));
      
      let totalQuantity = 0;
      if (!invSnap.empty) {
        totalQuantity = Number(invSnap.docs[0].data().totalQuantity || 0);
      }

      await offlineSafeWrite(
        setDoc(invRef, { 
          mccId,
          capacity,
          totalQuantity,
          availableQuantity: totalQuantity - netIssued,
          updatedAt: new Date().toISOString()
        }, { merge: true }),
        'milk_can_inventory_sync'
      );
    } catch (error) {
      console.error("Error updating inventory available:", error);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || isSavingRecord) return;
    setIsSavingRecord(true);
    setActionError(null);

    const { _pendingSync, id: _ignoreId, ...cleanForm } = formData as any;
    const data = {
      ...cleanForm,
      quantity: Number(formData.quantity),
      issuedBy: profile?.fullName || profile?.email || 'System',
      updatedAt: new Date().toISOString()
    };

    try {
      let newRecords = [...records];
      let savedId = editingId || '';
      let queuedOffline = false;
      if (editingId) {
        const res = await offlineSafeWrite(updateDoc(doc(db, 'milk_cans', editingId), data), 'milk_cans_update');
        queuedOffline = res.queuedOffline;
        newRecords = records.map(r => r.id === editingId ? { ...r, ...data } : r);
        setEditingId(null);
      } else {
        const ref = doc(collection(db, 'milk_cans'));
        savedId = ref.id;
        const res = await offlineSafeWrite(setDoc(ref, { ...data, createdAt: new Date().toISOString() }), 'milk_cans_create');
        queuedOffline = res.queuedOffline;
        newRecords = [...records, { id: ref.id, ...data }];
      }
      
      // Update inventory using the predicted state to avoid race conditions with onSnapshot
      await updateInventoryAvailable(formData.mccId, formData.capacity, newRecords);
      
      setIsAdding(false);
      setFormData({ ...formData, sellerId: '', sellerName: '', phone: '', quantity: '1', remarks: '' });
      if (savedId) {
        setLastUpdatedId(savedId);
        window.setTimeout(() => setLastUpdatedId(prev => (prev === savedId ? null : prev)), 1800);
      }
      setSuccessMsg(queuedOffline ? 'Milk can entry saved offline — queued for sync.' : 'Milk can record saved.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error: any) {
      handleFirestoreError(error, OperationType.WRITE, 'milk_cans');
      raiseError(error?.message || 'Failed to save milk can record.');
    } finally {
      setIsSavingRecord(false);
    }
  };

  const handleDeleteRecord = async (rec: any) => {
    if (!canDelete) return;
    const { id, _pendingSync, ...restorePayload } = rec;
    try {
      await offlineSafeWrite(deleteDoc(doc(db, 'milk_cans', id)), 'milk_cans_delete');
      const remainingRecords = records.filter(r => r.id !== id);
      await updateInventoryAvailable(rec.mccId, rec.capacity, remainingRecords);
      setUndoDeleted({ id, payload: restorePayload, label: rec.sellerName || 'Milk can entry' });
    } catch (error: any) {
      handleFirestoreError(error, OperationType.DELETE, `milk_cans/${id}`);
      raiseError(error?.message || 'Could not delete milk can record.');
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const item = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(setDoc(doc(db, 'milk_cans', item.id), item.payload), 'milk_cans_restore');
      await updateInventoryAvailable(item.payload.mccId, item.payload.capacity, [...records, { id: item.id, ...item.payload }]);
      setLastUpdatedId(item.id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === item.id ? null : prev)), 1800);
      setSuccessMsg('Deleted milk can entry restored.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error: any) {
      raiseError('Failed to restore entry: ' + error.message);
    }
  };

  const handleInventorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || isSubmitting) return;

    setInventoryMessage(null);
    setIsSubmitting(true);

    const invDocId = `${inventoryForm.mccId}_${inventoryForm.capacity}`;
    const total = Number(inventoryForm.totalQuantity);
    
    if (!inventoryForm.mccId) {
      setInventoryMessage({ type: 'error', text: 'Please select an MCC' });
      setErrorTick(n => n + 1);
      setIsSubmitting(false);
      return;
    }

    // Calculate current net issued
    const mccRecords = records.filter(r => r.mccId === inventoryForm.mccId && r.capacity === inventoryForm.capacity);
    const taken = mccRecords.filter(r => r.status === 'Taken').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
    const returned = mccRecords.filter(r => r.status === 'Returned').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
    const netIssued = taken - returned;

    const data = {
      mccId: inventoryForm.mccId,
      capacity: inventoryForm.capacity,
      totalQuantity: total,
      availableQuantity: total - netIssued,
      updatedAt: new Date().toISOString()
    };

    try {
      const res = await offlineSafeWrite(setDoc(doc(db, 'milk_can_inventory', invDocId), data), 'milk_can_inventory_update');
      setInventoryMessage({
        type: 'success',
        text: res.queuedOffline ? 'Stock updated offline — queued for sync.' : 'Stock updated successfully!'
      });
      setTimeout(() => {
        setIsManagingInventory(false);
        setInventoryMessage(null);
      }, 1600);
    } catch (error: any) {
      console.error("Inventory update error:", error);
      const errorDetail = error?.message || 'Permission denied';
      setInventoryMessage({ 
        type: 'error', 
        text: `Failed to update stock: ${errorDetail}.` 
      });
      setErrorTick(n => n + 1);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredRecords = useMemo(() => {
    return records.filter(rec => {
      const matchesSearch = rec.sellerName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                           rec.driverName?.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesMcc = mccFilter === 'all' || rec.mccId === mccFilter;
      const matchesStatus = statusFilter === 'all' || rec.status === statusFilter;
      return matchesSearch && matchesMcc && matchesStatus;
    }).sort((a, b) => {
      const dateA = new Date(a.date).getTime();
      const dateB = new Date(b.date).getTime();
      if (dateA !== dateB) return dateA - dateB;
      return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    });
  }, [records, searchTerm, mccFilter, statusFilter]);

  const summary = records.reduce((acc, rec) => {
    const cap = rec.capacity || '30L';
    if (!acc[cap]) acc[cap] = { taken: 0, returned: 0, total: 0 };
    
    const qty = Number(rec.quantity) || 0;
    if (rec.status === 'Taken') {
      acc[cap].taken += qty;
      acc.totalIssued += qty;
    } else {
      acc[cap].returned += qty;
      acc.totalReturned += qty;
    }
    acc[cap].total += qty;
    return acc;
  }, { totalIssued: 0, totalReturned: 0 } as any);

  if (loading && records.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading milk cans..." /></div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-on-surface">Milk Cans Issued</h1>
          <p className="text-on-surface-variant text-sm">Track milk containers provided to sellers</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {canWrite && (
            <>
              <button 
                onClick={() => setIsManagingInventory(!isManagingInventory)} 
                className="glass-card bg-white/95 text-primary px-4 py-2 rounded-lg font-bold flex items-center gap-2 border border-primary/20 text-sm cursor-pointer"
              >
                {isManagingInventory ? <X size={18} /> : <Package size={18} />} {isManagingInventory ? 'Cancel' : 'Manage Inventory'}
              </button>
              <button 
                onClick={() => { setActionError(null); setIsAdding(!isAdding); }} 
                className="bg-primary text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 shadow-lg text-sm cursor-pointer"
              >
                {isAdding ? <X size={18} /> : <Plus size={18} />} {isAdding ? 'Cancel' : 'Issue Can'}
              </button>
            </>
          )}
        </div>
      </div>

      {(!offlineSync.isOnline || offlineSync.hasPendingWrites) && (
        <div className={cn(
          'p-3 rounded-xl border text-xs font-bold flex items-center gap-2 animate-micro-pop glass-surface print:hidden',
          !offlineSync.isOnline ? 'bg-amber-50/90 border-amber-300 text-amber-900' : 'bg-primary/[0.06] border-primary/25 text-primary'
        )}>
          {!offlineSync.isOnline ? <WifiOff size={15} /> : <CloudUpload size={15} />}
          <span>
            {!offlineSync.isOnline
              ? 'Offline mode active — milk can records are saved locally and sync automatically when reconnected.'
              : `Syncing ${offlineSync.pendingCount} pending offline change(s)...`}
          </span>
        </div>
      )}

      {(pageAccess.isReadOnly || pageAccess.isWriteOnly) && (
        <div className="p-3 rounded-xl border border-primary/20 bg-primary/[0.04] text-xs font-bold text-on-surface flex items-center gap-2 glass-surface print:hidden">
          {pageAccess.isReadOnly ? (
            <>
              <Eye size={15} className="text-primary shrink-0" />
              <span>Read-Only Access: You can view milk can inventory and balances. Issuing or modifying stock is disabled.</span>
            </>
          ) : (
            <>
              <PenTool size={15} className="text-primary shrink-0" />
              <span>Write-Only Access: You can issue/return cans or update stock. Inventory summaries and logs are hidden.</span>
            </>
          )}
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl flex items-center gap-2 text-xs font-bold animate-micro-pop print:hidden">
          <Check size={16} className="animate-check-draw shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {actionError && (
        <div key={errorTick} className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-center gap-2 print:hidden animate-error-shake">
          <AlertCircle size={18} />
          <span className="text-sm font-medium">{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="ml-auto"><X size={16} /></button>
        </div>
      )}

      {/* Inventory Management Modal */}
      <Modal
        isOpen={isManagingInventory}
        onClose={() => {
          setIsManagingInventory(false);
          setInventoryMessage(null);
        }}
        title="Milk Can Master Stock Management"
        icon={<Package size={20} />}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleInventorySubmit} className="space-y-4 sm:space-y-5 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">MCC Station</label>
              <select 
                value={inventoryForm.mccId} 
                onChange={e => setInventoryForm({...inventoryForm, mccId: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold transition-all" 
                required
              >
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Can Capacity</label>
              <select 
                value={inventoryForm.capacity} 
                onChange={e => setInventoryForm({...inventoryForm, capacity: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold transition-all"
              >
                <option value="30L">30L</option>
                <option value="50L">50L</option>
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Total Owned Stock Qty</label>
              <div className="relative">
                <input 
                  type="number" 
                  value={inventoryForm.totalQuantity} 
                  onChange={e => setInventoryForm({...inventoryForm, totalQuantity: e.target.value})} 
                  className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 pl-4 pr-14 font-bold tabular-nums" 
                  placeholder="Total cans in system"
                  required 
                />
                <div className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-on-surface-variant pointer-events-none">Cans</div>
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Calculated Availability</label>
              <div className="h-11 flex items-center px-4 bg-white rounded-xl border border-primary/15 min-w-0">
                <span className="text-sm font-bold text-primary truncate tabular-nums">
                  {inventory.find(i => i.mccId === inventoryForm.mccId && i.capacity === inventoryForm.capacity)?.availableQuantity || 0} Cans Available
                </span>
              </div>
            </div>
          </div>

          {inventoryMessage && (
            <div
              key={inventoryMessage.type === 'error' ? errorTick : 'ok'}
              className={cn(
                "p-3.5 rounded-xl text-xs font-semibold text-center border",
                inventoryMessage.type === 'success'
                  ? "bg-green-50 border-green-200 text-green-700 animate-micro-pop"
                  : "bg-red-50 border-red-200 text-red-700 animate-error-shake"
              )}
            >
              {inventoryMessage.text}
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-primary/15">
            <button 
              type="button" 
              onClick={() => setIsManagingInventory(false)}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-bold text-xs text-on-surface-variant hover:bg-primary/[0.06] transition-all text-center"
            >
              Close
            </button>
            <button 
              type="submit" 
              disabled={isSubmitting}
              className="w-full sm:w-auto bg-primary text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSubmitting ? <LiquidPillLoader inline tone="white" size="xs" /> : <><Check size={16} /> Update Stock</>}
            </button>
          </div>
        </form>
      </Modal>

      {canRead && (
      <>
      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/15 shadow-sm flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-on-surface-variant mb-1">Total Cans Taken</p>
            <p className="text-3xl font-black text-amber-700 tabular-nums">{summary.totalIssued}</p>
            <p className="text-[11px] text-on-surface-variant mt-1">Gross quantity issued to sellers</p>
          </div>
          <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 shrink-0">
            <Milk size={20} />
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-primary/15 shadow-sm flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-on-surface-variant mb-1">Total Cans Returned</p>
            <p className="text-3xl font-black text-green-700 tabular-nums">{summary.totalReturned}</p>
            <p className="text-[11px] text-on-surface-variant mt-1">Gross quantity returned to MCCs</p>
          </div>
          <div className="p-2.5 rounded-lg bg-green-50 border border-green-200 text-green-700 shrink-0">
            <History size={20} />
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-primary/20 border-t-4 border-t-primary shadow-sm flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-on-surface-variant mb-1">Net Cans with Sellers</p>
            <p className="text-3xl font-black text-primary tabular-nums">{summary.totalIssued - summary.totalReturned}</p>
            <p className="text-[11px] text-on-surface-variant mt-1">Currently outstanding in the field</p>
          </div>
          <div className="p-2.5 rounded-lg bg-primary/10 border border-primary/20 text-primary shrink-0">
            <Package size={20} />
          </div>
        </div>
      </div>

      {/* Inventory & Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {['30L', '50L'].map(cap => {
          const data = summary[cap] || { taken: 0, returned: 0, total: 0 };
          const totalStock = inventory.filter(i => i.capacity === cap && (mccFilter === 'all' ? true : i.mccId === mccFilter)).reduce((sum, i) => sum + Number(i.totalQuantity), 0);
          const availableStock = inventory.filter(i => i.capacity === cap && (mccFilter === 'all' ? true : i.mccId === mccFilter)).reduce((sum, i) => sum + Number(i.availableQuantity), 0);

          return (
            <div key={cap} className="bg-white p-5 rounded-xl border border-primary/15 shadow-sm">
              <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                <h3 className="text-sm font-bold text-on-surface flex items-center gap-2">
                  <Milk size={16} className="text-primary" /> {cap} Capacity {mccFilter !== 'all' ? `(${mccs.find(m => m.id === mccFilter)?.name})` : 'Global'}
                </h3>
                <div className="flex gap-2 tabular-nums">
                  <span className="bg-white border border-primary/15 text-on-surface text-xs font-semibold px-2.5 py-1 rounded-md">
                    Stock: {totalStock}
                  </span>
                  <span className={cn(
                    "text-xs font-semibold px-2.5 py-1 rounded-md",
                    availableStock > 0 ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                  )}>
                    Available: {availableStock}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                <div className="bg-white p-3 rounded-lg border border-primary/15">
                  <p className="text-xs font-semibold text-on-surface-variant">Taken</p>
                  <p className="text-lg font-bold text-amber-700 mt-0.5">{data.taken}</p>
                </div>
                <div className="bg-white p-3 rounded-lg border border-primary/15">
                  <p className="text-xs font-semibold text-on-surface-variant">Returned</p>
                  <p className="text-lg font-bold text-green-700 mt-0.5">{data.returned}</p>
                </div>
                <div className="bg-white p-3 rounded-lg border border-primary/15">
                  <p className="text-xs font-semibold text-on-surface-variant">Net Issued</p>
                  <p className="text-lg font-bold text-on-surface mt-0.5">{data.taken - data.returned}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-sm flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
        <div className="w-full sm:flex-1 sm:min-w-[200px] relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={18} />
          <input 
            placeholder="Search seller..." 
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-10 h-10 bg-white border border-neutral-200 rounded-lg text-sm"
          />
        </div>
        {isGlobalViewer && (
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Filter size={18} className="text-on-surface-variant shrink-0" />
            <select 
              value={mccFilter} 
              onChange={e => setMccFilter(e.target.value)}
              className="flex-1 sm:flex-none bg-white border border-neutral-200 rounded-lg text-sm h-10 px-3"
            >
              <option value="all">All MCCs</option>
              {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
            </select>
          </div>
        )}
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter size={18} className="text-on-surface-variant shrink-0" />
          <select 
            value={statusFilter} 
            onChange={e => setStatusFilter(e.target.value)}
            className="flex-1 sm:flex-none bg-white border border-neutral-200 rounded-lg text-sm h-10 px-3"
          >
            <option value="all">All Status</option>
            <option value="Taken">Taken</option>
            <option value="Returned">Returned</option>
          </select>
        </div>
        <div className="flex flex-wrap sm:flex-nowrap items-end gap-2 w-full lg:w-auto">
          <DateInput
            value={startDate}
            onChange={handleStartDateChange}
            max={endDate || undefined}
            label="From"
            className="flex-1 min-w-[144px] sm:w-40 sm:flex-none"
          />
          <DateInput
            value={endDate}
            onChange={handleEndDateChange}
            min={startDate || undefined}
            label="To"
            className="flex-1 min-w-[144px] sm:w-40 sm:flex-none"
          />
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setStartDate('');
                setEndDate('');
              }}
              className="h-10 sm:h-11 px-3 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 text-xs font-bold text-on-surface-variant cursor-pointer shrink-0"
            >
              Clear
            </button>
          )}
        </div>
      </div>
      </>
      )}

      {/* Issuing Form Modal */}
      <Modal
        isOpen={isAdding}
        onClose={() => {
          setIsAdding(false);
          setEditingId(null);
          setFormData({ ...formData, sellerId: '', sellerName: '', phone: '', quantity: '1', remarks: '' });
        }}
        title={editingId ? "Update Milk Can Record" : "Issue Milk Can to Supplier"}
        icon={<Milk size={20} />}
        maxWidth="max-w-4xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-5 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-3.5 sm:gap-5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">MCC Station</label>
              <select 
                value={formData.mccId} 
                onChange={e => setFormData({...formData, mccId: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold transition-all" 
                required
              >
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <DateInput 
                value={formData.dateIssued} 
                onChange={val => setFormData({...formData, dateIssued: val})}
                label="Date Issued"
              />
            </div>
            <div className="space-y-1 text-xs min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Seller / Supplier</label>
              <TypeAhead
                items={sellers.filter(s => (s.mccIds && s.mccIds.includes(formData.mccId)) || !formData.mccId)}
                onSelect={(seller) => {
                  setFormData({
                    ...formData,
                    sellerId: seller.id,
                    sellerName: seller.name,
                    phone: seller.phone || ''
                  });
                }}
                onClear={() => {
                  setFormData({
                    ...formData,
                    sellerId: '',
                    sellerName: '',
                    phone: ''
                  });
                }}
                labelExtractor={(s) => s.name}
                subLabelExtractor={(s) => {
                  if (!s.mccIds || s.mccIds.length === 0) return 'No MCC';
                  return s.mccIds.map((id: string) => mccs.find(m => m.id === id)?.name).filter(Boolean).join(', ');
                }}
                placeholder="Type to search seller..."
                defaultValue={formData.sellerName}
                required
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Supplier Phone</label>
              <input placeholder="---" value={formData.phone} readOnly className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold text-on-surface-variant cursor-not-allowed tabular-nums" />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Can Capacity</label>
              <select value={formData.capacity} onChange={e => setFormData({...formData, capacity: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold">
                <option value="30L">30L</option>
                <option value="50L">50L</option>
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Quantity Issued</label>
              <div className="relative">
                <input 
                  type="number" 
                  value={formData.quantity} 
                  onChange={e => setFormData({...formData, quantity: e.target.value})} 
                  className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 pl-4 pr-14 font-bold tabular-nums" 
                  required 
                />
                <div className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-on-surface-variant pointer-events-none">Cans</div>
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Movement Status</label>
              <select value={formData.status} onChange={e => setFormData({...formData, status: e.target.value})} className={cn(
                "w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-bold transition-colors",
                formData.status === 'Taken' ? "text-amber-700" : "text-green-700"
              )}>
                <option value="Taken">Taken</option>
                <option value="Returned">Returned</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-on-surface-variant block mb-1">Additional Remarks</label>
            <textarea value={formData.remarks} onChange={e => setFormData({...formData, remarks: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-16 sm:h-20 p-3.5 sm:p-4 font-medium" placeholder="Condition of can upon issue/return..." />
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-primary/15">
            <button 
              type="button" 
              onClick={() => {
                setIsAdding(false);
                setEditingId(null);
              }}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-bold text-xs text-on-surface-variant hover:bg-primary/[0.06] transition-all text-center"
            >
              Cancel
            </button>
            <button 
              type="submit" 
              disabled={isSavingRecord}
              className="w-full sm:w-auto bg-primary text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {isSavingRecord ? <LiquidPillLoader inline tone="white" size="xs" /> : <><Check size={16} /> {editingId ? 'Update Record' : 'Save Record'}</>}
            </button>
          </div>
        </form>
      </Modal>

      {canRead && (
      <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto custom-scrollbar-light">
        <table className="w-full text-left min-w-[680px]">
          <thead className="bg-neutral-50 border-b border-neutral-200 text-[11px] uppercase tracking-wider text-neutral-700 font-bold">
            <tr>
              <th className="px-6 py-3">#</th>
              <th className="px-6 py-3">Date</th>
              <th className="px-6 py-3">MCC</th>
              <th className="px-6 py-3">Seller</th>
              <th className="px-6 py-3">Capacity</th>
              <th className="px-6 py-3">Qty</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200/80">
            {filteredRecords.sort((a, b) => new Date(b.dateIssued).getTime() - new Date(a.dateIssued).getTime()).map((rec, index) => (
              <tr key={rec.id} className={cn("hover:bg-neutral-50 transition-colors", lastUpdatedId === rec.id && "animate-row-updated")}>
                <td className="px-6 py-3.5 text-xs font-semibold text-on-surface-variant tabular-nums">{index + 1}</td>
                <td className="px-6 py-3.5 text-sm tabular-nums">
                  <div className="flex items-center gap-1.5">
                    <span>{safeFormat(rec.dateIssued, 'dd/MM/yyyy')}</span>
                    {rec._pendingSync && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">Queued</span>
                    )}
                  </div>
                </td>
                <td className="px-6 py-3.5 text-sm">{mccs.find(m => m.id === rec.mccId)?.name || 'Unknown'}</td>
                <td className="px-6 py-3.5 text-sm">
                  <div className="font-bold text-on-surface">{rec.sellerName}</div>
                  <div className="text-xs text-on-surface-variant tabular-nums">{rec.phone}</div>
                </td>
                <td className="px-6 py-3.5 text-sm tabular-nums">{rec.capacity}</td>
                <td className="px-6 py-3.5 text-sm font-bold tabular-nums">{rec.quantity}</td>
                <td className="px-6 py-3.5">
                  <span className={cn(
                    "px-2 py-0.5 rounded-md text-[11px] font-bold uppercase",
                    rec.status === 'Taken' ? "bg-amber-100 text-amber-700" : "bg-green-100 text-green-700"
                  )}>
                    {rec.status}
                  </span>
                </td>
                <td className="px-6 py-3.5 text-right">
                  <div className="flex justify-end gap-2">
                    {canWrite && (
                      <>
                        <button onClick={() => { setEditingId(rec.id); setFormData(rec); setIsAdding(true); }} className="p-1 hover:text-primary transition-colors cursor-pointer"><Edit2 size={16} /></button>
                        {canDelete && (
                          <button onClick={() => handleDeleteRecord(rec)} className="p-1 hover:text-error transition-colors cursor-pointer" title="Delete record"><Trash2 size={16} /></button>
                        )}
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {filteredRecords.length === 0 && (
          <div className="text-center py-20">
            <Milk className="mx-auto text-primary/35 mb-4" size={48} />
            <p className="text-on-surface-variant">No milk can records found.</p>
          </div>
        )}
      </div>
      )}

      <UndoToastBanner
        visible={Boolean(undoDeleted)}
        label={undoDeleted ? `Deleted ${undoDeleted.label}` : ''}
        onUndo={handleUndoDelete}
        onDismiss={() => setUndoDeleted(null)}
      />
    </div>
  );
}
