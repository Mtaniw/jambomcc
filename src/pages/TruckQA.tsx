import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, updateDoc, doc, deleteDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { Plus, Trash2, Edit2, Truck, Beaker, CheckCircle2, AlertCircle, QrCode, FileText, Save, Search, FileSpreadsheet, Printer, Share2, ArrowUp, ArrowDown, ArrowUpDown, WifiOff, CloudUpload, Check, X, Eye, PenTool } from 'lucide-react';
import { cn, formatNumber, formatNumberInput, parseDecimal } from '../lib/utils';
import { format, startOfMonth } from 'date-fns';
import { getTanzaniaTodayStr, safeFormat, getSystemStartDate } from '../lib/dateUtils';
import { DateInput, DateRangeInput } from '../components/DateInput';
import { RESAZURIN_SCALE, getResazurinGrade } from '../lib/qualityConstants';
import { ResazurinBadge } from '../components/ResazurinBadge';
import { TypeAhead } from '../components/TypeAhead';
import { ImportModal } from '../components/ImportModal';
import { Modal } from '../components/Modal';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton, UndoToastBanner } from '../components/MicroMotions';
import { Upload } from 'lucide-react';
import { Html5QrcodeScanner } from 'html5-qrcode';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';

export default function TruckQA() {
  const { profile, effectiveRole, permissions } = useAuth();
  const offlineSync = useOfflineSync();
  const [records, setRecords] = useState<any[]>(() => readCachedCollection('truck_qa'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [drivers, setDrivers] = useState<any[]>(() => readCachedCollection('drivers'));
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;
  const [showScanner, setShowScanner] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<any | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editData, setEditData] = useState<any>(null);
  const [dateRange, setDateRange] = useState({
    start: format(startOfMonth(new Date()), 'yyyy-MM-dd'),
    end: getTanzaniaTodayStr()
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [mccFilter, setMccFilter] = useState('all');
  const [sortField, setSortField] = useState<'date' | 'litresLoaded'>('date');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [settings, setSettings] = useState<any>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastUpdatedId, setLastUpdatedId] = useState<string | null>(null);
  const [undoDeleted, setUndoDeleted] = useState<{ id: string; payload: Record<string, any>; label: string } | null>(null);

  const raiseError = (msg: string) => {
    setActionError(msg);
    setErrorTick(n => n + 1);
  };

  const isActualAdmin = Boolean(profile && ['Admin', 'Super User'].includes(profile.role));
  const isGlobalViewer = Boolean(isActualAdmin || (profile && ['Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director', 'Quality Controller', 'Cashier'].includes(effectiveRole as string)));
  const roleDefaultCanWrite = Boolean(isActualAdmin || (profile && ['Quality Controller', 'Milk Receiving Unit (MRU)', 'Admin', 'Super User', 'Cashier'].includes(effectiveRole as string)));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Truck & QA', roleDefaultCanWrite);
  const hasAccess = Boolean(profile && pageAccess.canViewPage);
  const canRead = pageAccess.canRead;
  const canWrite = pageAccess.canWrite;
  const canDelete = isActualAdmin ? true : (pageAccess.hasCustomOverride ? pageAccess.canDelete : Boolean(profile && ['Quality Controller', 'Cashier'].includes(effectiveRole as string)));

  const filteredRecords = useMemo(() => {
    return records.filter(rec => {
      const matchesSearch = rec.truckReg.toLowerCase().includes(searchTerm.toLowerCase()) ||
                           rec.driverName.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesMcc = mccFilter === 'all' || rec.mccId === mccFilter;
      
      return matchesSearch && matchesMcc;
    }).sort((a, b) => {
      let comparison = 0;
      if (sortField === 'date') {
        const dateA = new Date(a.date).getTime();
        const dateB = new Date(b.date).getTime();
        comparison = dateA - dateB;
      } else {
        comparison = Number(a[sortField] || 0) - Number(b[sortField] || 0);
      }
      
      if (comparison === 0) {
        comparison = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
      }
      return sortOrder === 'desc' ? -comparison : comparison;
    });
  }, [records, searchTerm, mccFilter, sortField, sortOrder]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const totalPages = Math.ceil(filteredRecords.length / pageSize);
  const paginatedRecords = filteredRecords.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const handleUpdateRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editData || !canWrite || isSaving) return;

    const { id, _pendingSync, ...updatePayload } = editData;

    const parsedTemp = parseDecimal(updatePayload.tempAtLoading);
    const parsedPh = parseDecimal(updatePayload.ph);
    const parsedDensity = parseDecimal(updatePayload.density);
    const rawFat = String(updatePayload.fatPercentage ?? '').trim();
    const parsedFat = rawFat !== '' ? parseDecimal(rawFat) : null;

    if (isNaN(parsedTemp) || parsedTemp < 0 || parsedTemp > 40) {
      raiseError('Temperature must be between 0 and 40°C.');
      return;
    }
    if (isNaN(parsedPh) || parsedPh < 0 || parsedPh > 14) {
      raiseError('pH must be between 0 and 14.');
      return;
    }
    if (isNaN(parsedDensity) || parsedDensity < 1 || parsedDensity > 1.1) {
      raiseError('Density must be between 1.000 and 1.100.');
      return;
    }
    if (parsedFat !== null && (isNaN(parsedFat) || parsedFat < 0 || parsedFat > 15)) {
      raiseError('Fat percentage must be between 0 and 15%.');
      return;
    }

    setIsSaving(true);
    setActionError(null);
    try {
      const docRef = doc(db, 'truck_qa', id);
      const finalData = {
        ...updatePayload,
        litresLoaded: parseDecimal(updatePayload.litresLoaded),
        weightKg: parseDecimal(updatePayload.weightKg),
        tempAtLoading: parsedTemp,
        ph: parsedPh,
        density: parsedDensity,
        fatPercentage: parsedFat,
        qtyReceived: parseDecimal(updatePayload.qtyReceived || 0),
        qtyRejected: parseDecimal(updatePayload.qtyRejected || 0),
        updatedAt: new Date().toISOString(),
      };

      const res = await offlineSafeWrite(updateDoc(docRef, finalData), 'truck_qa_update');
      setExpandedId(null);
      setEditData(null);
      setLastUpdatedId(id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === id ? null : prev)), 1800);
      setSuccessMsg(res.queuedOffline ? 'QA dispatch updated offline — queued for sync.' : 'QA dispatch updated.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'truck_qa');
      raiseError('Failed to update record. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteRecord = async (rec: any) => {
    if (!canDelete) return;
    const { id, _pendingSync, ...restorePayload } = rec;
    try {
      await offlineSafeWrite(deleteDoc(doc(db, 'truck_qa', id)), 'truck_qa_delete');
      setUndoDeleted({ id, payload: restorePayload, label: rec.truckReg || 'Dispatch record' });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `truck_qa/${id}`);
      raiseError('Could not delete record.');
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const item = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(setDoc(doc(db, 'truck_qa', item.id), item.payload), 'truck_qa_restore');
      setLastUpdatedId(item.id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === item.id ? null : prev)), 1800);
      setSuccessMsg('Deleted dispatch record restored.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error: any) {
      raiseError('Failed to restore dispatch record: ' + error.message);
    }
  };

  const [formData, setFormData] = useState({
    mccId: '',
    date: getTanzaniaTodayStr(),
    truckReg: '',
    driverName: '',
    driverPhone: '',
    litresLoaded: '',
    weightKg: '',
    tempAtLoading: '',
    sealNo: 'NIL',
    organoleptic: 'Normal',
    ph: '6.7',
    alcoholTest: 'Pass',
    density: '1.030',
    fatPercentage: '',
    resazurin: '6',
    h2o2: 'Pass',
    neutralizers: 'Pass',
    clotOnBoiling: 'No Clot',
    antibiotic: 'Negative',
    qtyReceived: '',
    qtyRejected: '0',
    remarks: ''
  });

  useEffect(() => {
    if (!profile) return;

    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
      if (list.length > 0 && !formData.mccId) setFormData(prev => ({ ...prev, mccId: list[0].id }));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    const unsubscribeDrivers = onSnapshot(collection(db, 'drivers'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('drivers', list);
      setDrivers(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'drivers'));

    const qStart = !dateRange.end || dateRange.start <= dateRange.end ? dateRange.start : dateRange.end;
    const qEnd = !dateRange.start || dateRange.end >= dateRange.start ? dateRange.end : dateRange.start;
    let q = query(collection(db, 'truck_qa'), where('date', '>=', qStart), where('date', '<=', qEnd));
    let canQuery = true;
    if (!isGlobalViewer) {
      if (profile.mccIds.length > 0) {
        q = query(collection(db, 'truck_qa'), where('mccId', 'in', profile.mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
      } else {
        canQuery = false;
        setRecords([]);
        setLoading(false);
      }
    }

    let unsubscribeRecords = () => {};
    if (canQuery) {
      unsubscribeRecords = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
        const list = snapshot.docs.map(d => ({
          id: d.id,
          ...d.data(),
          _pendingSync: d.metadata.hasPendingWrites
        }));
        cacheLocalCollection('truck_qa', list);
        setRecords(list);
        setLoading(false);
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa'));
    }

    const unsubscribeSettings = onSnapshot(doc(db, 'settings', 'global_config'), (snap) => {
      if (snap.exists()) setSettings(snap.data());
    }, (error) => handleFirestoreError(error, OperationType.GET, 'settings/global_config'));

    return () => {
      unsubscribeMccs();
      unsubscribeDrivers();
      unsubscribeRecords();
      unsubscribeSettings();
    };
  }, [profile, isGlobalViewer, dateRange.start, dateRange.end]);

  useEffect(() => {
    if (showScanner) {
      const scanner = new Html5QrcodeScanner("reader", { fps: 10, qrbox: 250 }, false);
      scanner.render((decodedText) => {
        setFormData(prev => ({ ...prev, truckReg: decodedText }));
        setShowScanner(false);
        scanner.clear();
      }, (error) => {
        // console.warn(error);
      });
      return () => {
        scanner.clear().catch(err => console.error("Failed to clear scanner", err));
      };
    }
  }, [showScanner]);

  useEffect(() => {
    if (formData.truckReg) {
      const driver = drivers.find(d => d.tankerReg.toLowerCase() === formData.truckReg.toLowerCase());
      if (driver) {
        setFormData(prev => ({
          ...prev,
          driverName: driver.name,
          driverPhone: driver.phone || '',
        }));
      }
    }
  }, [formData.truckReg, drivers]);

  useEffect(() => {
    const litres = parseDecimal(formData.litresLoaded);
    const density = parseDecimal(formData.density);
    if (litres && density) {
      const weight = formatNumberInput(litres * density, 2);
      if (weight !== formData.weightKg) {
        setFormData(prev => ({ ...prev, weightKg: weight }));
      }
    }
  }, [formData.litresLoaded, formData.density, formData.weightKg]);

  useEffect(() => {
    if (editData) {
      const litres = parseDecimal(editData.litresLoaded);
      const density = parseDecimal(editData.density);
      if (litres && density) {
        const weight = formatNumberInput(litres * density, 2);
        if (weight !== editData.weightKg) {
          setEditData(prev => prev ? ({ ...prev, weightKg: weight }) : null);
        }
      }
    }
  }, [editData?.litresLoaded, editData?.density, editData?.weightKg]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || isSaving) return;

    const parsedTemp = parseDecimal(formData.tempAtLoading);
    const parsedPh = parseDecimal(formData.ph);
    const parsedDensity = parseDecimal(formData.density);
    const rawFat = String(formData.fatPercentage ?? '').trim();
    const parsedFat = rawFat !== '' ? parseDecimal(rawFat) : null;

    if (isNaN(parsedTemp) || parsedTemp < 0 || parsedTemp > 40) {
      raiseError('Temperature must be between 0 and 40°C.');
      return;
    }
    if (isNaN(parsedPh) || parsedPh < 0 || parsedPh > 14) {
      raiseError('pH must be between 0 and 14.');
      return;
    }
    if (isNaN(parsedDensity) || parsedDensity < 1 || parsedDensity > 1.1) {
      raiseError('Density must be between 1.000 and 1.100.');
      return;
    }
    if (parsedFat !== null && (isNaN(parsedFat) || parsedFat < 0 || parsedFat > 15)) {
      raiseError('Fat percentage must be between 0 and 15%.');
      return;
    }

    setIsSaving(true);
    setActionError(null);
    try {
      const ref = doc(collection(db, 'truck_qa'));
      const data = {
        ...formData,
        litresLoaded: parseDecimal(formData.litresLoaded),
        weightKg: parseDecimal(formData.weightKg),
        tempAtLoading: parsedTemp,
        ph: parsedPh,
        density: parsedDensity,
        fatPercentage: parsedFat,
        qtyReceived: formData.qtyReceived ? parseDecimal(formData.qtyReceived) : null,
        qtyRejected: formData.qtyRejected ? parseDecimal(formData.qtyRejected) : 0,
        qualityController: profile?.fullName || profile?.email || 'System',
        createdAt: new Date().toISOString()
      };

      const res = await offlineSafeWrite(setDoc(ref, data), 'truck_qa_create');
      setIsAdding(false);
      setFormData({ ...formData, truckReg: '', driverName: '', litresLoaded: '', weightKg: '', tempAtLoading: '', fatPercentage: '', sealNo: 'NIL', remarks: '' });
      setLastUpdatedId(ref.id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === ref.id ? null : prev)), 1800);
      setSuccessMsg(res.queuedOffline ? 'Dispatch recorded offline — queued for sync.' : 'Dispatch & QA recorded.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'truck_qa');
      raiseError('Failed to save record. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleImport = async (data: any[]) => {
    const now = new Date().toISOString();
    for (const row of data) {
      const mcc = mccs.find(m => m.name.toLowerCase() === String(row.MCC).toLowerCase() || m.id === String(row.MCC));
      if (!mcc) throw new Error(`MCC "${row.MCC}" not found.`);

      const litres = Number(row.LitresLoaded);
      const density = Number(row.Density || 1.030);
      const weight = Number(row.WeightKg || formatNumber(litres * density, 2));
      const ref = doc(collection(db, 'truck_qa'));

      const rawFatImport = row.Fat ?? row.FatPct ?? row.FatPercentage;
      const parsedFatImport = rawFatImport !== undefined && rawFatImport !== '' ? Number(String(rawFatImport).replace(',', '.')) : null;

      await offlineSafeWrite(setDoc(ref, {
        mccId: mcc.id,
        date: row.Date,
        truckReg: row.TruckReg,
        driverName: row.DriverName || 'Unknown',
        driverPhone: row.DriverPhone || '',
        litresLoaded: litres,
        weightKg: weight,
        sealNo: row.SealNo || '',
        tempAtLoading: Number(row.Temp || 4),
        ph: Number(String(row.PH || 6.7).replace(',', '.')),
        alcoholTest: row.AlcoholTest || 'Pass',
        density: density,
        fatPercentage: parsedFatImport !== null && !isNaN(parsedFatImport) ? parsedFatImport : null,
        resazurin: String(row.Resazurin || '6'),
        antibiotic: row.Antibiotic || 'Negative',
        organoleptic: row.Organoleptic || 'Normal',
        qtyReceived: row.QtyReceived ? Number(row.QtyReceived) : null,
        qtyRejected: Number(row.QtyRejected || 0),
        qualityController: row.QualityController || row.Grader || profile?.fullName || profile?.email || 'System',
        remarks: row.Remarks || 'Imported',
        createdAt: now,
        updatedAt: now,
        recordedBy: profile?.fullName || profile?.email || 'System'
      }), 'truck_qa_import');
    }
  };

  const handleSort = (field: 'date' | 'litresLoaded') => {
    if (sortField === field) {
      setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  const SortIcon = ({ field }: { field: 'date' | 'litresLoaded' }) => {
    if (sortField !== field) return <ArrowUpDown size={14} className="opacity-20 group-hover:opacity-100 transition-opacity" />;
    return sortOrder === 'asc' ? <ArrowUp size={14} className="text-primary" /> : <ArrowDown size={14} className="text-primary" />;
  };

  const generatePDF = (rec: any) => {
    const doc = new jsPDF();
    const mccName = mccs.find(m => m.id === rec.mccId)?.name || 'Unknown MCC';
    
    doc.setFontSize(20);
    doc.text("Truck Quality Assurance Report", 105, 15, { align: 'center' });
    
    doc.setFontSize(12);
    doc.text(`Report Date: ${format(new Date(), 'dd/MM/yyyy HH:mm')}`, 14, 25);
    doc.text(`Sent Date: ${safeFormat(rec.date, 'dd/MM/yyyy')}`, 14, 32);
    doc.text(`Received Date: ${rec.receivedAt ? safeFormat(rec.receivedAt, 'dd/MM/yyyy') : '---'}`, 14, 39);
    doc.text(`MCC: ${mccName}`, 14, 46);
    doc.text(`Truck Reg: ${rec.truckReg}`, 14, 53);
    doc.text(`Driver: ${rec.driverName}`, 14, 60);
    doc.text(`Milk Loaded: ${formatNumber(rec.litresLoaded, 2, true, true)} L`, 14, 67);
    doc.text(`Weight: ${formatNumber(rec.weightKg, 2, true, true)} KG`, 14, 74);
    doc.text(`Seal No: ${rec.sealNo || 'N/A'}`, 14, 81);

    const qaData = [
      ['Parameter', 'Result', 'Status'],
      ['Temperature', `${formatNumber(rec.tempAtLoading, 2)}°C`, rec.tempAtLoading <= 6 ? 'Pass' : 'Fail'],
      ['pH', formatNumber(rec.ph, 2), (rec.ph >= 6.6 && rec.ph <= 6.8) ? 'Pass' : 'Fail'],
      ['Alcohol Test', rec.alcoholTest, rec.alcoholTest === 'Pass' ? 'Pass' : 'Fail'],
      ['Density', formatNumber(rec.density, 3), (rec.density >= 1.028 && rec.density <= 1.032) ? 'Pass' : 'Fail'],
      ['Butterfat (%)', rec.fatPercentage !== null && rec.fatPercentage !== undefined ? `${formatNumber(rec.fatPercentage, 2)}%` : 'N/A', rec.fatPercentage ? (Number(rec.fatPercentage) >= 3.2 ? 'Pass' : 'Low') : 'N/A'],
      ['Resazurin', `${getResazurinGrade(rec.resazurin).label} - ${getResazurinGrade(rec.resazurin).description}`, Number(rec.resazurin) >= 4 ? 'Pass' : 'Fail'],
      ['Antibiotic', rec.antibiotic, rec.antibiotic === 'Negative' ? 'Pass' : 'Fail'],
      ['Organoleptic', rec.organoleptic, rec.organoleptic === 'Normal' ? 'Pass' : 'Fail'],
      ['H2O2', rec.h2o2 || 'N/A', rec.h2o2 === 'Pass' ? 'Pass' : 'Fail'],
      ['Neutralizers', rec.neutralizers || 'N/A', rec.neutralizers === 'Pass' ? 'Pass' : 'Fail'],
    ];

    autoTable(doc, {
      startY: 88,
      head: [qaData[0]],
      body: qaData.slice(1),
      theme: 'grid',
      headStyles: { fillColor: [0, 102, 204] },
    });

    const lastY = (doc as any).lastAutoTable?.finalY ?? 170;
    doc.text(`Quality Controller: ${rec.qualityController || rec.grader || 'N/A'}`, 14, lastY + 15);
    doc.text(`Remarks: ${rec.remarks || 'None'}`, 14, lastY + 22);

    doc.save(`QA_Report_${rec.truckReg}_${safeFormat(rec.date, 'dd-MM-yyyy')}.pdf`);
  };

  const exportAllToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('Truck Dispatch & QA Report', 14, 22);
    doc.setFontSize(11);
    doc.text(`Period: ${safeFormat(dateRange.start, 'dd/MM/yyyy')} to ${safeFormat(dateRange.end, 'dd/MM/yyyy')}`, 14, 30);

    const tableData = filteredRecords.map((rec, index) => [
      index + 1,
      safeFormat(rec.date, 'dd/MM/yyyy'),
      rec.receivedAt ? safeFormat(rec.receivedAt, 'dd/MM/yyyy') : '---',
      rec.truckReg,
      rec.driverName,
      `${formatNumber(rec.litresLoaded, 2, true, true)} L`,
      `${rec.qtyReceived ? formatNumber(rec.qtyReceived, 2, true, true) : '---'} L`,
      `${rec.qtyReceived ? (rec.qtyReceived - rec.litresLoaded > 0 ? '+' : '') + formatNumber(rec.qtyReceived - rec.litresLoaded, 2, true, true) : '---'} L`,
      `${formatNumber(rec.tempAtLoading, 2)}°C`,
      rec.factoryStatus || 'In Transit'
    ]);

    autoTable(doc, {
      startY: 40,
      head: [['#', 'Sent Date', 'Received Date', 'Truck', 'Driver', 'Loaded', 'Received', 'Diff', 'Temp', 'Status']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [0, 102, 204] }
    });

    doc.save(`Truck_QA_Export_${safeFormat(dateRange.start, 'dd-MM-yyyy')}_${safeFormat(dateRange.end, 'dd-MM-yyyy')}.pdf`);
  };

  const exportAllToExcel = () => {
    const data = filteredRecords.map((rec, index) => ({
      'Sno#': index + 1,
      'Sent Date': safeFormat(rec.date, 'dd/MM/yyyy'),
      'Received Date': rec.receivedAt ? safeFormat(rec.receivedAt, 'dd/MM/yyyy') : '---',
      'Truck Reg': rec.truckReg,
      Driver: rec.driverName,
      'Litres Loaded': rec.litresLoaded,
      'Weight (KG)': rec.weightKg,
      'Temp (°C)': rec.tempAtLoading,
      pH: rec.ph,
      Alcohol: rec.alcoholTest,
      Density: rec.density,
      'Fat (%)': rec.fatPercentage ?? '',
      Resazurin: rec.resazurin,
      Antibiotic: rec.antibiotic,
      'Qty Received': rec.qtyReceived || 0,
      'Difference (L)': rec.qtyReceived ? (rec.qtyReceived - rec.litresLoaded) : 0,
      'Qty Rejected': rec.qtyRejected || 0,
      Status: rec.factoryStatus || 'In Transit',
      'Quality Controller': rec.qualityController || rec.grader || '',
      Remarks: rec.remarks
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Truck QA");
    XLSX.writeFile(wb, `Truck_QA_Export_${safeFormat(dateRange.start, 'dd-MM-yyyy')}_${safeFormat(dateRange.end, 'dd-MM-yyyy')}.xlsx`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = new jsPDF();
        doc.text('Truck Dispatch & QA Report', 14, 22);
        const tableData = filteredRecords.map(rec => [
          safeFormat(rec.date, 'dd/MM/yyyy'),
          rec.receivedAt ? safeFormat(rec.receivedAt, 'dd/MM/yyyy') : '---',
          rec.truckReg,
          rec.driverName,
          formatNumber(rec.litresLoaded, 2, true, true),
          rec.factoryStatus || 'In Transit'
        ]);
        autoTable(doc, {
          startY: 30,
          head: [['Sent Date', 'Received Date', 'Truck', 'Driver', 'Liters', 'Status']],
          body: tableData,
        });
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Truck_QA_${format(new Date(), 'dd-MM-yyyy')}.pdf`, { type: 'application/pdf' });

        await navigator.share({
          title: 'Truck Dispatch & QA Report',
          text: `Summary of tanker dispatches for ${safeFormat(dateRange.start, 'dd/MM/yyyy')} - ${safeFormat(dateRange.end, 'dd/MM/yyyy')}`,
          files: [file]
        });
      } catch (err) {
        console.error('Error sharing:', err);
      }
    } else {
      raiseError('Sharing is not supported on this browser. Please use the download buttons.');
    }
  };

  const stats = useMemo(() => {
    return filteredRecords.reduce((acc, rec) => {
      const loaded = Number(rec.litresLoaded || 0);
      const received = Number(rec.qtyReceived || 0);
      const rejected = Number(rec.qtyRejected || 0);
      
      acc.totalLoaded += loaded;
      acc.totalReceived += received;
      acc.totalRejected += rejected;
      acc.totalDiff += (rec.qtyReceived ? (received - loaded) : 0);
      
      return acc;
    }, {
      totalLoaded: 0,
      totalReceived: 0,
      totalRejected: 0,
      totalDiff: 0
    });
  }, [filteredRecords]);

  if (loading && records.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading tanker QA records..." /></div>;

  if (!hasAccess) {
    return (
      <div className="flex flex-col items-center justify-center p-20 glass-surface bg-white/95 rounded-xl border border-primary/15 shadow-sm">
        <AlertCircle size={48} className="text-error mb-4" />
        <h2 className="text-xl font-bold text-on-surface">Access Restricted</h2>
        <p className="text-on-surface-variant">You do not have permission to view this page.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="neu-surface p-3 sm:p-3.5 rounded-xl border border-neutral-200 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 print:hidden">
        {canRead ? (
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:flex-1 min-w-0">
            <div className="relative w-full sm:w-52 md:w-60">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={15} />
              <input 
                placeholder="Search Truck Reg or Driver..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 bg-white border border-neutral-200 rounded-lg text-xs h-10 sm:h-9 transition-colors focus:border-primary focus:outline-none"
              />
            </div>

            <select 
              value={mccFilter} 
              onChange={e => setMccFilter(e.target.value)}
              className="px-2.5 bg-white border border-neutral-200 rounded-lg text-xs font-semibold h-10 sm:h-9 transition-colors"
            >
              <option value="all">All MCCs</option>
              {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
            </select>

            <select 
              value={sortOrder} 
              onChange={e => setSortOrder(e.target.value as any)}
              className="px-2.5 bg-white border border-neutral-200 rounded-lg text-xs font-semibold h-10 sm:h-9"
            >
              <option value="desc">Recent first</option>
              <option value="asc">Oldest first</option>
            </select>

            <DateRangeInput
              startDate={dateRange.start}
              endDate={dateRange.end}
              onStartChange={(val) =>
                setDateRange((prev) => ({
                  start: val,
                  end: val && prev.end && val > prev.end ? val : prev.end,
                }))
              }
              onEndChange={(val) =>
                setDateRange((prev) => ({
                  start: val && prev.start && val < prev.start ? val : prev.start,
                  end: val,
                }))
              }
            />
          </div>
        ) : (
          <div className="hidden lg:block lg:flex-1 min-w-0" />
        )}

        <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 w-full lg:w-auto lg:ml-auto min-w-0">
          {canRead && (
            <>
              <button onClick={() => window.print()} className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center bg-white border border-primary/15 rounded-lg hover:bg-primary/[0.04] transition-colors cursor-pointer shrink-0" title="Print List">
                <Printer size={16} />
              </button>
              <DownloadProgressButton
                onDownload={exportAllToExcel}
                icon={<FileSpreadsheet size={16} />}
                className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 bg-green-50 text-green-700 border border-green-200 rounded-lg hover:bg-green-100"
                title="Export to Excel"
              />
              <DownloadProgressButton
                onDownload={exportAllToPDF}
                icon={<FileText size={16} />}
                className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 bg-primary/10 text-primary border border-primary/20 rounded-lg hover:bg-primary/20"
                title="Export to PDF"
              />
              <button onClick={handleShare} className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center bg-white border border-primary/15 text-on-surface rounded-lg hover:bg-primary/[0.04] transition-colors cursor-pointer shrink-0" title="Share Report">
                <Share2 size={16} />
              </button>
            </>
          )}
          {canWrite && (
            <button onClick={() => setShowImportModal(true)} className="glass-card bg-white/95 border border-primary/15 text-on-surface px-3 min-h-[42px] sm:min-h-9 py-2 sm:py-1.5 rounded-lg font-bold inline-flex items-center justify-center gap-1.5 shadow-sm hover:bg-primary/5 transition-colors text-xs cursor-pointer whitespace-nowrap shrink-0 leading-normal">
              <Upload size={15} className="shrink-0" /> Import
            </button>
          )}
          {canWrite && (
            <button onClick={() => { setActionError(null); setIsAdding(true); }} className="w-full sm:w-auto bg-primary text-white px-4 sm:px-3.5 min-h-[42px] sm:min-h-9 py-2.5 sm:py-1.5 rounded-lg font-bold inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer whitespace-nowrap shrink-0 leading-normal">
              <Plus size={15} className="shrink-0" /> New Dispatch
            </button>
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
              ? 'Offline mode active — tanker QA entries are saved locally and sync automatically when reconnected.'
              : `Syncing ${offlineSync.pendingCount} pending offline change(s)...`}
          </span>
        </div>
      )}

      {(pageAccess.isReadOnly || pageAccess.isWriteOnly) && (
        <div className="p-3 rounded-xl border border-neutral-200 bg-white text-xs font-bold text-on-surface flex items-center gap-2 glass-surface print:hidden">
          {pageAccess.isReadOnly ? (
            <>
              <Eye size={15} className="text-primary shrink-0" />
              <span>Read-Only Access: You can view and export tanker QA records. Adding, editing, or deleting is disabled.</span>
            </>
          ) : (
            <>
              <PenTool size={15} className="text-primary shrink-0" />
              <span>Write-Only Access: You can log and import tanker dispatches. Summary stats and historical QA logs are hidden.</span>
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

      {canRead && (
      <>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-2.5 text-primary mb-3">
            <div className="p-2 bg-primary/10 border border-primary/20 rounded-lg">
              <Truck size={18} />
            </div>
            <span className="text-xs font-semibold text-on-surface-variant">Total Dispatched</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-on-surface tracking-tight tabular-nums">{formatNumber(stats.totalLoaded, 2, true, true)} L</h2>
          <p className="text-xs text-on-surface-variant mt-1">Estimated volume sent</p>
        </div>

        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-2.5 text-green-700 mb-3">
            <div className="p-2 bg-green-50 border border-green-200 rounded-lg">
              <CheckCircle2 size={18} />
            </div>
            <span className="text-xs font-semibold text-on-surface-variant">Actual Received</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-on-surface tracking-tight tabular-nums">{formatNumber(stats.totalReceived, 2, true, true)} L</h2>
          <p className="text-xs text-on-surface-variant mt-1">Volume verified</p>
        </div>

        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className={cn(
            "flex items-center gap-2.5 mb-3",
            stats.totalDiff >= 0 ? "text-green-700" : "text-error"
          )}>
            <div className={cn(
              "p-2 rounded-lg border",
              stats.totalDiff >= 0 ? "bg-green-50 border-green-200" : "bg-red-50 border-red-200"
            )}>
              <AlertCircle size={18} />
            </div>
            <span className="text-xs font-semibold text-on-surface-variant">Total Difference</span>
          </div>
          <h2 className={cn(
            "text-2xl sm:text-3xl font-black tracking-tight tabular-nums",
            stats.totalDiff >= 0 ? "text-green-700" : "text-error"
          )}>
            {stats.totalDiff > 0 ? '+' : ''}{formatNumber(stats.totalDiff, 2, true, true)} L
          </h2>
          <p className="text-xs text-on-surface-variant mt-1">Transit variance</p>
        </div>
      </div>
      </>
      )}

      <Modal
        isOpen={isAdding}
        onClose={() => setIsAdding(false)}
        title="Record New Tanker Dispatch"
        icon={<Truck size={20} />}
        maxWidth="max-w-4xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-6 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">MCC</label>
              <select value={formData.mccId} onChange={e => setFormData({...formData, mccId: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-lg text-sm h-11 px-3.5 font-semibold" required>
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <DateInput 
                value={formData.date} 
                onChange={val => setFormData({...formData, date: val})}
                label="Date"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Truck Reg No.</label>
              <div className="flex gap-2 min-w-0">
                <TypeAhead
                  className="flex-1 min-w-0"
                  items={drivers}
                  onSelect={(driver) => {
                    setFormData({...formData, truckReg: driver.tankerReg});
                  }}
                  onClear={() => {
                    setFormData({...formData, truckReg: '', driverName: '', driverPhone: ''});
                  }}
                  labelExtractor={(d) => d.tankerReg}
                  subLabelExtractor={(d) => d.name}
                  placeholder="T 123 ABC"
                  defaultValue={formData.truckReg}
                  required
                />
                <button type="button" onClick={() => setShowScanner(!showScanner)} className="px-3 bg-white border border-primary/15 rounded-xl text-primary hover:bg-primary/10 transition-colors h-11 shrink-0 flex items-center justify-center">
                  <QrCode size={20} />
                </button>
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Driver Name</label>
              <input placeholder="Driver Full Name" value={formData.driverName} onChange={e => setFormData({...formData, driverName: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold" required />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Driver Phone</label>
              <input placeholder="Phone Number" value={formData.driverPhone} onChange={e => setFormData({...formData, driverPhone: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold tabular-nums" />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Milk Loaded in Liters</label>
              <input 
                type="text" 
                inputMode="decimal" 
                placeholder="0" 
                value={formData.litresLoaded} 
                onChange={e => setFormData({...formData, litresLoaded: e.target.value.replace(',', '.')})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold tabular-nums" 
                required 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Weight (KG)</label>
              <input 
                type="text" 
                placeholder="0" 
                value={formatNumber(formData.weightKg, 2, false, true)} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold text-on-surface-variant tabular-nums" 
                readOnly
                title="Auto-calculated from Liters * Density"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Seal No.</label>
              <input placeholder="Seal Number" value={formData.sealNo} onChange={e => setFormData({...formData, sealNo: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold" required />
            </div>
          </div>

          {showScanner && (
            <div className="bg-white p-3 sm:p-4 rounded-xl border border-primary/20">
              <div id="reader" className="max-w-sm mx-auto overflow-hidden rounded-lg"></div>
              <p className="text-center text-xs mt-2 text-on-surface-variant">Scan Truck QR Code</p>
            </div>
          )}

          <div className="border-t border-primary/15 pt-4">
            <h3 className="text-sm font-bold flex items-center gap-2 mb-3 sm:mb-4 text-on-surface"><Beaker size={16} className="text-primary" /> Lab Test Results</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Temp (°C)</label>
                <input type="text" inputMode="decimal" value={formData.tempAtLoading} onChange={e => setFormData({...formData, tempAtLoading: e.target.value.replace(',', '.')})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold tabular-nums" required />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">pH (6.6-6.8)</label>
                <input type="text" inputMode="decimal" value={formData.ph} onChange={e => setFormData({...formData, ph: e.target.value.replace(',', '.')})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold tabular-nums" required />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Alcohol Test</label>
                <select value={formData.alcoholTest} onChange={e => setFormData({...formData, alcoholTest: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold">
                  <option value="Pass">Pass</option>
                  <option value="Fail">Fail</option>
                </select>
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Density</label>
                <input 
                  type="text" 
                  inputMode="decimal" 
                  value={formData.density} 
                  onChange={e => setFormData({...formData, density: e.target.value.replace(',', '.')})} 
                  className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold tabular-nums" 
                  required 
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Fat (%)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 4.10"
                  value={formData.fatPercentage}
                  onChange={e => setFormData({...formData, fatPercentage: e.target.value.replace(',', '.')})}
                  className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold tabular-nums"
                />
              </div>
              <div className="space-y-1 min-w-0 sm:col-span-2 md:col-span-1">
                <div className="flex items-center gap-2 mb-1">
                  <label className="text-xs font-semibold text-on-surface-variant">Resazurin</label>
                  <div 
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: getResazurinGrade(formData.resazurin).dotColor }}
                  ></div>
                </div>
                <select value={formData.resazurin} onChange={e => setFormData({...formData, resazurin: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold">
                  {RESAZURIN_SCALE.map(grade => (
                    <option key={grade.value} value={grade.value}>{grade.label} ({grade.description})</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Antibiotic</label>
                <select value={formData.antibiotic} onChange={e => setFormData({...formData, antibiotic: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 font-semibold">
                  <option value="Negative">Negative</option>
                  <option value="Positive">Positive</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-primary/15">
            <button 
              type="button" 
              onClick={() => setIsAdding(false)} 
              className="w-full sm:w-auto px-6 py-2.5 bg-primary/[0.06] hover:bg-primary/15 text-on-surface rounded-xl font-bold text-xs transition-colors text-center"
            >
              Cancel
            </button>
            <button 
              type="submit" 
              disabled={isSaving}
              className="w-full sm:w-auto bg-primary hover:bg-primary-dark text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-colors text-center flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isSaving ? <LiquidPillLoader inline tone="white" size="xs" /> : 'Save Dispatch & QA'}
            </button>
          </div>
        </form>
      </Modal>

      {canRead && (
      <>
      <div className="glass-surface bg-white rounded-xl border border-neutral-200 shadow-sm overflow-x-auto custom-scrollbar-light">
        <table className="w-full text-left text-xs min-w-[860px]">
          <thead className="bg-neutral-50 border-b border-neutral-200 font-bold uppercase text-[11px] tracking-wider text-neutral-700">
            <tr>
              <th className="px-3 py-3 border-b border-neutral-200 w-10 text-center">No.</th>
              <th 
                className="px-3 py-3 border-b border-neutral-200 cursor-pointer hover:bg-neutral-100 transition-colors group"
                onClick={() => handleSort('date')}
              >
                <div className="flex items-center gap-1.5">
                  Date
                  <SortIcon field="date" />
                </div>
              </th>
              <th className="px-3 py-3 border-b border-neutral-200">Truck</th>
              <th className="px-3 py-3 border-b border-neutral-200">MCC</th>
              <th 
                className="px-3 py-3 border-b border-neutral-200 cursor-pointer hover:bg-neutral-100 transition-colors group"
                onClick={() => handleSort('litresLoaded')}
              >
                <div className="flex items-center gap-1.5 text-right justify-end">
                  Load (L)
                  <SortIcon field="litresLoaded" />
                </div>
              </th>
              <th className="px-3 py-3 border-b border-neutral-200 text-right">Rec. (L)</th>
              <th className="px-3 py-3 border-b border-neutral-200 text-right">Diff (L)</th>
              <th className="px-3 py-3 border-b border-neutral-200 text-center">Temp</th>
              <th className="px-3 py-3 border-b border-neutral-200 text-center">pH</th>
              <th className="px-3 py-3 border-b border-neutral-200 text-center">Fat %</th>
              <th className="px-3 py-3 border-b border-neutral-200 text-center">Status</th>
              <th className="px-3 py-3 border-b border-neutral-200 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {paginatedRecords.map((rec, index) => {
              const isTempFail = (rec.tempAtLoading || 0) > 6;
              const parsedPhValue = Number(String(rec.ph || '').replace(',', '.'));
              const isPhFail = isNaN(parsedPhValue) || parsedPhValue < 6.6 || parsedPhValue > 6.8;
              const isAlcoholFail = rec.alcoholTest === 'Fail';
              const isAntibioticFail = rec.antibiotic === 'Positive';
              const isLabFail = isTempFail || isPhFail || isAlcoholFail || isAntibioticFail;
              
              // Status logic: 
              // 1. If factory rejected it, it's Rejected.
              // 2. If factory received it, it's Passed (even with partial rejects).
              // 3. If in transit, base it on Lab tests.
              let statusLabel = 'Passed';
              let statusColorClass = 'text-green-600 bg-green-50';
              let statusIcon = <CheckCircle2 size={12} />;

              if (rec.factoryStatus === 'Rejected') {
                statusLabel = 'Rejected';
                statusColorClass = 'text-error bg-red-50';
                statusIcon = <AlertCircle size={12} />;
              } else if (rec.factoryStatus === 'Received') {
                statusLabel = 'Passed';
                statusColorClass = 'text-green-600 bg-green-50';
                statusIcon = <CheckCircle2 size={12} />;
              } else if (isLabFail) {
                statusLabel = 'Rejected';
                statusColorClass = 'text-error bg-red-50';
                statusIcon = <AlertCircle size={12} />;
              }

              const isExpanded = expandedId === rec.id;

              return (
                <tr 
                  key={rec.id}
                  onClick={() => {
                    if (!canWrite) return;
                    setEditData({
                      ...rec,
                      litresLoaded: formatNumber(rec.litresLoaded, 2, true, true),
                      fatPercentage: rec.fatPercentage !== null && rec.fatPercentage !== undefined && rec.fatPercentage !== '' ? formatNumber(rec.fatPercentage, 2, true, true) : '',
                      qtyReceived: rec.qtyReceived !== null && rec.qtyReceived !== undefined ? formatNumber(rec.qtyReceived, 2, true, true) : '',
                      qtyRejected: rec.qtyRejected !== null && rec.qtyRejected !== undefined ? formatNumber(rec.qtyRejected, 2, true, true) : '0.00',
                    });
                    setExpandedId(rec.id);
                  }}
                  className={cn(
                    "hover:bg-neutral-50 transition-colors group whitespace-nowrap",
                    canWrite && "cursor-pointer",
                    isExpanded && "bg-neutral-50",
                    lastUpdatedId === rec.id && "animate-row-updated"
                  )}
                >
                  <td className="px-3 py-2.5 text-xs font-semibold text-on-surface-variant text-center tabular-nums">{(currentPage - 1) * pageSize + index + 1}</td>
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-semibold text-primary">Sent</span>
                          <span className="font-semibold shrink-0">{safeFormat(rec.date, 'dd/MM/yy')}</span>
                          {rec._pendingSync && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">Queued</span>
                          )}
                        </div>
                        {rec.receivedAt && (
                          <div className="flex items-center gap-1.5 text-green-700">
                            <span className="text-[10px] font-semibold">Rec.</span>
                            <span className="font-semibold shrink-0">{safeFormat(rec.receivedAt, 'dd/MM/yy')}</span>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs font-bold group-hover:text-primary transition-colors truncate max-w-[90px]">{rec.truckReg}</td>
                    <td className="px-3 py-2.5 text-xs font-semibold text-on-surface-variant truncate max-w-[110px]">
                      {mccs.find(m => m.id === rec.mccId)?.name || 'Unknown'}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-bold text-right tabular-nums">{formatNumber(rec.litresLoaded, 2, true, true)} L</td>
                    <td className={cn(
                      "px-3 py-2.5 text-xs font-bold text-right tabular-nums",
                      !rec.qtyReceived ? "text-on-surface-variant" :
                      Number(rec.qtyReceived) >= Number(rec.litresLoaded) ? "text-green-700" : "text-error"
                    )}>
                      {rec.qtyReceived ? `${formatNumber(rec.qtyReceived, 2, true, true)} L` : '---'}
                    </td>
                    <td className={cn(
                      "px-3 py-2.5 text-xs font-bold text-right tabular-nums",
                      !rec.qtyReceived ? "text-on-surface-variant" :
                      (Number(rec.qtyReceived) - Number(rec.litresLoaded)) > 0 ? "text-green-700" : 
                      (Number(rec.qtyReceived) - Number(rec.litresLoaded)) < 0 ? "text-error" : "text-on-surface-variant"
                    )}>
                      {rec.qtyReceived ? `${(Number(rec.qtyReceived) - Number(rec.litresLoaded)) > 0 ? '+' : ''}${formatNumber(Number(rec.qtyReceived) - Number(rec.litresLoaded), 2, true, true)} L` : '---'}
                    </td>
                    <td className="px-3 py-2.5 text-center tabular-nums">
                      <span className={cn("px-2 py-0.5 rounded-md text-[11px] font-bold inline-flex items-center", isTempFail ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700")}>
                        {formatNumber(rec.tempAtLoading, 1)}°
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-center tabular-nums">
                      <span className={cn("px-2 py-0.5 rounded-md text-[11px] font-bold inline-flex items-center", isPhFail ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700")}>
                        {formatNumber(rec.ph, 1)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-center tabular-nums">
                      {rec.fatPercentage !== null && rec.fatPercentage !== undefined && rec.fatPercentage !== '' ? (
                        <span className={cn(
                          "px-2 py-0.5 rounded-md text-[11px] font-bold inline-flex items-center",
                          Number(rec.fatPercentage) >= 3.2 ? "bg-amber-50 text-amber-800" : "bg-red-100 text-red-700"
                        )}>
                          {formatNumber(rec.fatPercentage, 2)}%
                        </span>
                      ) : (
                        <span className="text-on-surface-variant font-medium">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <span className={cn(
                        "inline-flex items-center gap-1 text-[11px] font-bold uppercase px-2 py-0.5 rounded-md w-fit mx-auto",
                        statusColorClass
                      )}>
                        {statusLabel}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex justify-end gap-1.5">
                        {canWrite && (
                          <button 
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setExpandedId(isExpanded ? null : rec.id); setEditData({ ...rec, litresLoaded: formatNumber(rec.litresLoaded, 2, true, true), fatPercentage: rec.fatPercentage !== null && rec.fatPercentage !== undefined && rec.fatPercentage !== '' ? formatNumber(rec.fatPercentage, 2, true, true) : '', qtyReceived: rec.qtyReceived !== null && rec.qtyReceived !== undefined ? formatNumber(rec.qtyReceived, 2, true, true) : '', qtyRejected: rec.qtyRejected !== null && rec.qtyRejected !== undefined ? formatNumber(rec.qtyRejected, 2, true, true) : '0.00' }); }}
                            className="bg-primary/10 text-primary p-1.5 rounded-lg hover:bg-primary/20 transition-all cursor-pointer"
                            title="Edit"
                            aria-label="Edit"
                          >
                            <Edit2 size={13} />
                          </button>
                        )}
                        <button 
                          type="button"
                          onClick={(e) => { e.stopPropagation(); generatePDF(rec); }}
                          className="bg-primary/[0.06] text-on-surface p-1.5 rounded-lg hover:bg-primary/15 transition-all cursor-pointer"
                          title="View PDF"
                          aria-label="View PDF"
                        >
                          <FileText size={13} />
                        </button>
                        {canDelete && (
                          <button 
                            type="button"
                            onClick={(e) => { 
                              e.stopPropagation(); 
                              handleDeleteRecord(rec);
                            }}
                            className="bg-error/10 text-error p-1.5 rounded-lg hover:bg-error/20 transition-all cursor-pointer"
                            title="Delete"
                            aria-label="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>
      )}

      <Modal
        isOpen={!!expandedId && !!editData}
        onClose={() => { setExpandedId(null); setEditData(null); }}
        title="Edit Dispatch & QA Record"
        icon={<Truck size={20} />}
        maxWidth="max-w-4xl"
      >
        {editData && (
          <form onSubmit={handleUpdateRecord} className="space-y-4 sm:space-y-6 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
              <div className="space-y-1 min-w-0">
                <DateInput 
                  value={editData.date} 
                  onChange={val => setEditData({...editData, date: val})}
                  label="Date"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Truck Reg No.</label>
                <input value={editData.truckReg} readOnly className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm font-semibold text-on-surface-variant h-11 px-3.5 sm:px-4" />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Driver Name</label>
                <input value={editData.driverName} onChange={e => setEditData({...editData, driverName: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold" />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Litres Loaded</label>
                <input 
                  type="text" 
                  inputMode="decimal" 
                  value={editData.litresLoaded} 
                  onChange={e => setEditData({...editData, litresLoaded: e.target.value})} 
                  onBlur={e => setEditData({...editData, litresLoaded: e.target.value.trim() ? formatNumber(e.target.value, 2, true, true) : ''})}
                  className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm font-bold h-11 px-3.5 sm:px-4 tabular-nums" 
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Weight (KG)</label>
                <input type="text" value={formatNumber(editData.weightKg, 2, false, true)} readOnly className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm text-on-surface-variant h-11 px-3.5 sm:px-4 tabular-nums" />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">Seal No.</label>
                <input value={editData.sealNo} onChange={e => setEditData({...editData, sealNo: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold" />
              </div>
            </div>

            <div className="border-t border-primary/15 pt-4">
              <h3 className="text-sm font-bold flex items-center gap-2 mb-3 sm:mb-4 text-on-surface">
                <Beaker size={18} className="text-primary" /> QA Parameters
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block mb-1">Temp (°C)</label>
                  <input type="text" inputMode="decimal" value={editData.tempAtLoading} onChange={e => setEditData({...editData, tempAtLoading: e.target.value.replace(',', '.')})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold tabular-nums" />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block mb-1">pH</label>
                  <input type="text" inputMode="decimal" value={editData.ph} onChange={e => setEditData({...editData, ph: e.target.value.replace(',', '.')})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold tabular-nums" />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block mb-1">Alcohol</label>
                  <select value={editData.alcoholTest} onChange={e => setEditData({...editData, alcoholTest: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold">
                    <option value="Pass">Pass</option>
                    <option value="Fail">Fail</option>
                  </select>
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block mb-1">Density</label>
                  <input 
                    type="text" 
                    inputMode="decimal" 
                    value={editData.density} 
                    onChange={e => setEditData({...editData, density: e.target.value.replace(',', '.')})} 
                    className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold tabular-nums" 
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block mb-1">Fat (%)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 4.10"
                    value={editData.fatPercentage ?? ''}
                    onChange={e => setEditData({...editData, fatPercentage: e.target.value.replace(',', '.')})}
                    className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold tabular-nums"
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block mb-1">Resazurin</label>
                  <select value={editData.resazurin} onChange={e => setEditData({...editData, resazurin: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold">
                    {RESAZURIN_SCALE.map(grade => (
                      <option key={grade.value} value={grade.value}>{grade.label}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block mb-1">Antibiotic</label>
                  <select value={editData.antibiotic} onChange={e => setEditData({...editData, antibiotic: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold">
                    <option value="Negative">Negative</option>
                    <option value="Positive">Positive</option>
                  </select>
                </div>
                <div className="space-y-1 min-w-0">
                   <label className="text-xs font-semibold text-on-surface-variant block mb-1">Qty Received (Hub)</label>
                   <input 
                     type="text" 
                     inputMode="decimal" 
                     value={editData.qtyReceived || ''} 
                     onChange={e => setEditData({...editData, qtyReceived: e.target.value})} 
                     onBlur={e => setEditData({...editData, qtyReceived: e.target.value.trim() ? formatNumber(e.target.value, 2, true, true) : ''})}
                     className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm font-bold text-green-700 h-11 px-3.5 sm:px-4 tabular-nums" 
                     placeholder="0.00" 
                   />
                </div>
                <div className="space-y-1 min-w-0">
                   <label className="text-xs font-semibold text-on-surface-variant block mb-1">Qty Rejected</label>
                   <input 
                     type="text" 
                     inputMode="decimal" 
                     value={editData.qtyRejected || '0'} 
                     onChange={e => setEditData({...editData, qtyRejected: e.target.value})} 
                     onBlur={e => setEditData({...editData, qtyRejected: e.target.value.trim() ? formatNumber(e.target.value, 2, true, true) : '0.00'})}
                     className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm text-error h-11 px-3.5 sm:px-4 font-bold tabular-nums" 
                   />
                </div>
              </div>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Remarks</label>
              <textarea value={editData.remarks} onChange={e => setEditData({...editData, remarks: e.target.value})} className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-16 sm:h-20 p-3 sm:p-4 font-medium" />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-primary/15">
              <button type="button" onClick={() => { setExpandedId(null); setEditData(null); }} className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-bold text-xs text-on-surface-variant hover:bg-primary/[0.06] transition-colors text-center">Cancel</button>
              <button type="submit" disabled={isSaving} className="w-full sm:w-auto justify-center bg-primary text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center gap-2 disabled:opacity-50">
                {isSaving ? <LiquidPillLoader inline tone="white" size="xs" /> : <><Save size={16} /> Update Record</>}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Pagination Controls */}
      {canRead && filteredRecords.length > pageSize && (
        <div className="glass-surface bg-white/95 px-4 sm:px-6 py-4 border border-primary/15 flex flex-col sm:flex-row items-center justify-between gap-3 rounded-xl">
          <div className="text-xs text-on-surface-variant font-medium text-center sm:text-left">
            Showing <span className="font-bold text-on-surface">{(currentPage - 1) * pageSize + 1}</span> to <span className="font-bold text-on-surface">{Math.min(currentPage * pageSize, filteredRecords.length)}</span> of <span className="font-bold text-on-surface">{filteredRecords.length}</span> dispatches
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
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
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
              onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
              disabled={currentPage === totalPages}
              className="px-3 sm:px-4 py-2 bg-white border border-primary/20 rounded-lg text-xs font-bold hover:bg-primary/5 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              Next
            </button>
          </div>
        </div>
      )}

      <ImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImport={handleImport}
        title="Import Truck & QA Records"
        templateFileName="Truck_QA_Template.xlsx"
        templateData={[
          { Date: getSystemStartDate(), MCC: 'MCC Name or ID', TruckReg: 'T 123 ABC', DriverName: 'John Doe', LitresLoaded: 10000, Temp: 4, PH: 6.7, Fat: 4.1, SealNo: 'S123' }
        ]}
        expectedColumns={['Date', 'MCC', 'TruckReg', 'LitresLoaded']}
      />

      <UndoToastBanner
        visible={Boolean(undoDeleted)}
        label={undoDeleted ? `Deleted ${undoDeleted.label}` : ''}
        onUndo={handleUndoDelete}
        onDismiss={() => setUndoDeleted(null)}
      />
    </div>
  );
}
