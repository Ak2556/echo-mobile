import React, { useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, TextInput, Pressable, Modal, StyleSheet, Share, ScrollView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeOut, FadeInDown, FadeInUp, Layout } from 'react-native-reanimated';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as FS from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { BlurView } from 'expo-blur';
import { Wallet, Trash, X, CaretLeft, CaretRight, Export, PencilSimple, MagnifyingGlass, Gauge, Target, CalendarCheck, TrendUp, TrendDown, Receipt, Users, FileText, ChartPieSlice, UserCircle, HandCoins, Bell, GearSix } from 'phosphor-react-native';
import { ActionSheet } from '../../components/common/ActionSheet';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { HeaderActionButton } from '../../components/ui/HeaderActionButton';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { MiniChip, MiniEmptyState } from '../../components/mini-apps/MiniKit';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { useTheme } from '../../lib/ui/theme';
import { useI18n } from '../../lib/i18n/i18n';
import { showToast } from '../../components/ui/Toast';
import { CURRENCIES, formatPrice, getCurrencySymbol, type CurrencyCode } from '../../lib/mini-apps/currency';
import {
  DEFAULT_EXPENSE_CURRENCY, EXPENSE_CATS, INCOME_CATS, ExpensesDoc, Transaction, TxType, Party, PartyType, KhataProfile,
  currentMonthKey, formatDate, loadExpensesDoc, monthKey, monthLabel,
  saveExpensesDoc, shiftMonth, transactionsToCsv, pnlToCsv, daybookToCsv, gstReportToCsv, generatePdfHtml,
  budgetStatus, categoryTotals, entryDateIso, entryDayKey, upsertTx,
} from '../../lib/mini-apps/expenses';
import { localDayKey, shiftDayKey } from '../../lib/core/localDate';
import { parseAmount } from '../../lib/mini-apps/amount';
import { MoneyCategoryIcon } from '../../components/mini-apps/MoneyCategoryIcon';
import { confirmAction } from '../../lib/ui/confirm';

const PROFILE_TERM: Record<KhataProfile, any> = {
  personal: {
    partiesTab: 'Friends & Family',
    addParty: 'Add a friend or relative to track lent/borrowed money.',
    customer: 'Friend (Lent)',
    supplier: 'Friend (Borrowed)',
    receivable: 'You Lent',
    payable: 'You Borrowed',
    types: { expense: 'Expense', income: 'Income', sale: 'Lent Money', receipt: 'Repayment In', purchase: 'Borrowed', payment: 'Repayment Out' },
    showGST: false,
    showInvoice: false,
  },
  business: {
    partiesTab: 'Parties & Ledgers',
    addParty: 'Add a transaction and create a customer or supplier to see their ledger.',
    customer: 'Customer',
    supplier: 'Supplier',
    receivable: 'You will get',
    payable: 'You will give',
    types: { expense: 'Expense', income: 'Income', sale: 'Sale Invoice', receipt: 'Payment In', purchase: 'Purchase Bill', payment: 'Payment Out' },
    showGST: true,
    showInvoice: true,
  },
  farmer: {
    partiesTab: 'Mandi & Labor',
    addParty: 'Add a buyer, supplier, or laborer to track agricultural dues.',
    customer: 'Buyer / Mandi',
    supplier: 'Supplier / Labor',
    receivable: 'Mandi Dues',
    payable: 'Labor / Seed Dues',
    types: { expense: 'Expense', income: 'Income', sale: 'Crop Sale', receipt: 'Payment In', purchase: 'Agri Purchase', payment: 'Payment Out' },
    showGST: false,
    showInvoice: true,
  },
};

function AddModal({ profile, currency, parties, initial, onAdd, onClose }: { profile: KhataProfile; currency: CurrencyCode; parties: Party[]; initial?: Transaction | null; onAdd: (tx: Transaction, newParty?: Party) => void; onClose: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
  const insets = useSafeAreaInsets();
  // Editing opens the same sheet filled in: a mistyped amount used to mean delete and re-add.
  const [type, setType] = useState<TxType>(initial?.type ?? 'expense');
  const [amount, setAmount] = useState(initial ? String(initial.amount) : '');
  const [category, setCategory] = useState(initial && initial.category !== initial.type ? initial.category : '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [partyId, setPartyId] = useState<string>(initial?.partyId ?? '');
  const [newPartyName, setNewPartyName] = useState('');
  const [invoiceNo, setInvoiceNo] = useState(initial?.invoiceNo ?? '');
  const [taxAmount, setTaxAmount] = useState(initial?.taxAmount ? String(initial.taxAmount) : '');
  // The day the entry belongs to. Always "now" before, so a forgotten expense could not be logged on its day.
  const todayKey = localDayKey();
  const [day, setDay] = useState(initial ? entryDayKey(initial.date) : todayKey);
  // Shown inline: a toast renders behind this full-screen modal, so a failed
  // Save looked like the button did nothing.
  const [error, setError] = useState('');
  
  const isKhata = type === 'sale' || type === 'purchase' || type === 'receipt' || type === 'payment';
  const cats = (type === 'expense' || type === 'purchase' || type === 'payment') ? EXPENSE_CATS : INCOME_CATS;
  const accentColor = (type === 'expense' || type === 'purchase' || type === 'payment') ? colors.danger : colors.success;

  const submit = () => {
    const num = parseAmount(amount);
    if (!num || num <= 0) { setError(tt('Enter a valid amount')); return; }
    if (!category && !isKhata) { setError(tt('Pick a category')); return; }
    
    let createdParty: Party | undefined;
    let finalPartyId = partyId;
    if (newPartyName.trim()) {
      createdParty = { id: Date.now().toString(), name: newPartyName.trim(), type: (type === 'sale' || type === 'receipt') ? 'customer' : 'supplier' };
      finalPartyId = createdParty.id;
    }

    onAdd({ 
      id: initial?.id ?? Date.now().toString(), 
      type, 
      amount: num, 
      category: category || type, 
      note: note.trim(), 
      // An unchanged day keeps the original timestamp (and its time of day).
      date: initial && entryDayKey(initial.date) === day ? initial.date : entryDateIso(day),
      partyId: finalPartyId || undefined,
      invoiceNo: invoiceNo.trim() || undefined,
      taxAmount: parseAmount(taxAmount) || undefined
    }, createdParty);
    onClose();
  };

  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
          <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', flex: 1 }}>{initial ? tt('Edit Entry') : tt('Add Entry')}</Text>
          <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light"><X color={colors.textMuted} size={22} /></AnimatedPressable>
        </View>

        <ScrollView contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}>
          {/* Tally Type toggle (2x3 Grid) */}
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{tt('ENTRY TYPE')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {(['expense', 'income', 'sale', 'receipt', 'purchase', 'payment'] as TxType[]).map(t => (
                <Pressable key={t} onPress={() => { setType(t); setCategory(''); setPartyId(''); setNewPartyName(''); }} style={{ width: '48%', paddingVertical: 14, borderRadius: radius.card, alignItems: 'center', backgroundColor: type === t ? (t === 'expense' || t === 'purchase' || t === 'payment' ? colors.danger : colors.success) : colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderWidth: type === t ? 0 : StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
                  <Text style={{ color: type === t ? colors.bgPure : colors.text, fontWeight: '800', fontSize: fontSizes.label, textTransform: 'capitalize' }}>
                    {tt(PROFILE_TERM[profile].types[t])}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Amount */}
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{tt('AMOUNT')}</Text>
            <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }} style={{ borderColor: colors.accent + '44' }}>
              <Text style={{ color: colors.accent, fontSize: 22, fontWeight: '900', marginRight: 8 }}>{getCurrencySymbol(currency)}</Text>
              <TextInput value={amount} onChangeText={v => { setAmount(v); setError(''); }} placeholder="0.00" placeholderTextColor={colors.textMuted} keyboardType="decimal-pad" autoFocus style={{ flex: 1, color: colors.text, fontSize: fontSizes.heading, fontWeight: '800', paddingVertical: 14 }} />
            </GlassPanel>
          </View>

          {/* Party Selection (Khata) */}
          {isKhata && (
            <View>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{tt('PARTY / LEDGER')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 12 }}>
                {parties.filter(p => (type === 'sale' || type === 'receipt') ? p.type === 'customer' : p.type === 'supplier').map(p => (
                  <Pressable key={p.id} onPress={() => { setPartyId(p.id); setNewPartyName(''); }}>
                    <View style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.md, backgroundColor: partyId === p.id ? colors.accent + '22' : (colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)'), borderWidth: partyId === p.id ? 1.5 : StyleSheet.hairlineWidth, borderColor: partyId === p.id ? colors.accent : colors.glassBorder }}>
                      <Text style={{ color: partyId === p.id ? colors.accent : colors.text, fontWeight: '700', fontSize: fontSizes.small }}>{p.name}</Text>
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
              {!partyId && (
                <TextInput value={newPartyName} onChangeText={setNewPartyName} placeholder={tt('Or enter new party name')} placeholderTextColor={colors.textMuted} style={{ color: colors.text, fontSize: 15, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 16, paddingVertical: 14 }} />
              )}
            </View>
          )}

          {/* Invoice & Tax */}
          {(type === 'sale' || type === 'purchase') && PROFILE_TERM[profile].showInvoice && (
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{tt(profile === 'farmer' ? 'RECEIPT/SLIP NO' : 'INVOICE NO')}</Text>
                <TextInput value={invoiceNo} onChangeText={setInvoiceNo} placeholder={profile === 'farmer' ? "SLP-01" : "INV-001"} placeholderTextColor={colors.textMuted} style={{ color: colors.text, fontSize: 15, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 16, paddingVertical: 14 }} />
              </View>
              {PROFILE_TERM[profile].showGST && (
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{tt('GST / TAX')}</Text>
                  <TextInput value={taxAmount} onChangeText={setTaxAmount} placeholder="0.00" keyboardType="decimal-pad" placeholderTextColor={colors.textMuted} style={{ color: colors.text, fontSize: 15, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 16, paddingVertical: 14 }} />
                </View>
              )}
            </View>
          )}

          {/* Category */}
          {!isKhata && (
            <View>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 10 }}>{tt('CATEGORY')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {cats.map(c => (
                  <Pressable key={c.label} onPress={() => { setCategory(c.label); setError(''); }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.md, backgroundColor: category === c.label ? colors.accent + '22' : (colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)'), borderWidth: category === c.label ? 1.5 : StyleSheet.hairlineWidth, borderColor: category === c.label ? colors.accent : colors.glassBorder }}>
                      <MoneyCategoryIcon category={c.label} color={category === c.label ? colors.accent : colors.textMuted} size={15} />
                      <Text style={{ color: category === c.label ? colors.accent : colors.text, fontWeight: '600', fontSize: fontSizes.small }}>{tt(c.label)}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* Date */}
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{tt('DATE')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Pressable onPress={() => setDay(d => shiftDayKey(d, -1))} hitSlop={10} accessibilityRole="button" accessibilityLabel={tt('Previous day')}>
                <View style={{ width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)' }}><CaretLeft color={colors.text} size={ICON_SIZE.sm} weight="bold" /></View>
              </Pressable>
              <Text style={{ flex: 1, textAlign: 'center', color: colors.text, fontSize: fontSizes.body, fontWeight: '700' }}>
                {day === todayKey ? tt('Today') : day === shiftDayKey(todayKey, -1) ? tt('Yesterday') : new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: day.slice(0, 4) === todayKey.slice(0, 4) ? undefined : 'numeric' })}
              </Text>
              <Pressable disabled={day >= todayKey} onPress={() => setDay(d => shiftDayKey(d, 1))} hitSlop={10} accessibilityRole="button" accessibilityLabel={tt('Next day')}>
                <View style={{ width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', opacity: day >= todayKey ? 0.3 : 1, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)' }}><CaretRight color={colors.text} size={ICON_SIZE.sm} weight="bold" /></View>
              </Pressable>
            </View>
          </View>

          {/* Note */}
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{tt('NOTE (optional)')}</Text>
            <TextInput value={note} onChangeText={setNote} placeholder={tt('What was this for?')} placeholderTextColor={colors.textMuted} style={{ color: colors.text, fontSize: 15, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, paddingHorizontal: 16, paddingVertical: 14 }} />
          </View>

          {error ? (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: fontSizes.label, fontWeight: '700', textAlign: 'center' }}>{error}</Text>
          ) : null}

          <AnimatedPressable onPress={submit} scaleValue={0.96} haptic="medium" style={{ backgroundColor: colors.accent, borderRadius: radius.card, paddingVertical: 16, alignItems: 'center', shadowColor: colors.accent, shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}>
            <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: fontSizes.body }}>{initial ? tt('Save Changes') : tt('Save Entry')}</Text>
          </AnimatedPressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

function daysInMonthKey(key: string): number {
  const [year, month] = key.split('-').map(Number);
  return new Date(year, month, 0).getDate();
}

function elapsedDaysForMonth(key: string): number {
  if (key !== currentMonthKey()) return daysInMonthKey(key);
  return new Date().getDate();
}

function ExportModal({ visible, onClose, onExport }: { visible: boolean; onClose: () => void; onExport: (idx: number) => void }) {
  const { colors, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
  const insets = useSafeAreaInsets();
  
  if (!visible) return null;

  return (
    <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(200)} style={[StyleSheet.absoluteFill, { zIndex: 99999, elevation: 99999 }]}>
      <BlurView intensity={colors.isDark ? 40 : 20} tint={colors.isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
        <Pressable style={{ width: '100%', maxWidth: 360 }}>
          <Animated.View entering={FadeInDown.springify().damping(18).stiffness(150)}>
            <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ overflow: 'hidden' }}>
              <View style={{ padding: 24, alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
                <View style={{ width: 48, height: 48, borderRadius: radius.full, backgroundColor: colors.accent + '22', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                  <Export color={colors.accent} size={ICON_SIZE.lg} weight="bold" />
                </View>
                <Text style={{ color: colors.text, fontSize: fontSizes.title, fontWeight: '800' }}>{tt('Reporting Engine')}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, marginTop: 4, textAlign: 'center' }}>{tt('Generate professional accounting reports')}</Text>
              </View>

              <ScrollView style={{ maxHeight: 400 }} showsVerticalScrollIndicator={false}>
                {[
                  { id: 1, title: 'P&L Summary', desc: 'Category-wise profit & loss', icon: ChartPieSlice },
                  { id: 2, title: 'All Transactions', desc: 'Raw CSV data dump', icon: FileText },
                  { id: 3, title: 'Day Book', desc: 'Daily ledger entries', icon: CalendarCheck },
                  { id: 4, title: 'GST Report', desc: 'Tax calculation & invoices', icon: Receipt },
                  { id: 5, title: 'PDF Statement', desc: 'Professional printable report', icon: FileText },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <AnimatedPressable key={item.id} onPress={() => { onExport(item.id); onClose(); }} haptic="medium" style={{ padding: 18, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                      <View style={{ width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', alignItems: 'center', justifyContent: 'center' }}>
                        <Icon color={colors.text} size={20} weight="duotone" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '700' }}>{tt(item.title)}</Text>
                        <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }}>{tt(item.desc)}</Text>
                      </View>
                      <CaretRight color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
                    </AnimatedPressable>
                  );
                })}
              </ScrollView>

              <AnimatedPressable onPress={onClose} haptic="light" style={{ padding: 20, alignItems: 'center', backgroundColor: colors.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)' }}>
                <Text style={{ color: colors.danger, fontSize: 17, fontWeight: '800' }}>{tt('Close')}</Text>
              </AnimatedPressable>
            </GlassPanel>
          </Animated.View>
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

// Removed MoneyPulsePanel for a cleaner, larger-scale layout

function BudgetModal({ budget, currency, onSave, onClose }: { budget: number | null; currency: CurrencyCode; onSave: (b: number | null) => void; onClose: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
  const insets = useSafeAreaInsets();
  const [value, setValue] = useState(budget ? String(budget) : '');
  const submit = () => {
    const n = parseAmount(value);
    onSave(Number.isFinite(n) && n > 0 ? n : null);
    onClose();
  };
  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
          <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', flex: 1 }}>{tt('Monthly Budget')}</Text>
          <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light"><X color={colors.textMuted} size={22} /></AnimatedPressable>
        </View>
        <View style={{ padding: 20, gap: 20 }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, lineHeight: 20 }}>
            {tt('How much do you plan to spend per month? Leave empty to remove the budget.')}
          </Text>
          <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
            <Text style={{ color: colors.accent, fontSize: 22, fontWeight: '900', marginRight: 8 }}>{getCurrencySymbol(currency)}</Text>
            <TextInput value={value} onChangeText={setValue} placeholder="1500" placeholderTextColor={colors.textMuted} keyboardType="decimal-pad" autoFocus style={{ flex: 1, color: colors.text, fontSize: fontSizes.heading, fontWeight: '800', paddingVertical: 14 }} />
          </GlassPanel>
          <AnimatedPressable onPress={submit} scaleValue={0.96} haptic="medium" style={{ backgroundColor: colors.accent, borderRadius: radius.card, paddingVertical: 16, alignItems: 'center' }}>
            <Text style={{ color: colors.bgPure, fontWeight: '800', fontSize: fontSizes.body }}>{tt('Save Budget')}</Text>
          </AnimatedPressable>
        </View>
      </View>
    </Modal>
  );
}

function CurrencyModal({ value, onSelect, onClose }: { value: CurrencyCode; onSelect: (currency: CurrencyCode) => void; onClose: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const filtered = CURRENCIES.filter(currency => !q || `${currency.code} ${currency.label}`.toLowerCase().includes(q));
  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
          <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', flex: 1 }}>{tt('Currency')}</Text>
          <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light"><X color={colors.textMuted} size={22} /></AnimatedPressable>
        </View>
        <View style={{ padding: 20, gap: 14, flex: 1 }}>
          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 }}>
            <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.sm} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={tt('Search USD, INR, Euro, Yen...')}
              placeholderTextColor={colors.textMuted}
              style={{ flex: 1, color: colors.text, fontSize: 14.5, paddingHorizontal: 10, paddingVertical: 12 }}
            />
          </GlassPanel>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: insets.bottom + 20 }}>
            {filtered.map(currency => {
              const active = currency.code === value;
              return (
                <Pressable
                  key={currency.code}
                  onPress={() => {
                    onSelect(currency.code);
                    onClose();
                  }}
                >
                  <View style={{
                    minHeight: 58,
                    borderRadius: radius.card,
                    paddingHorizontal: 14,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    backgroundColor: active ? colors.accent + '22' : colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                    borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                    borderColor: active ? colors.accent : colors.glassBorder,
                  }}>
                    <Text style={{ fontSize: 23 }}>{currency.flag}</Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: active ? colors.accent : colors.text, fontSize: 15, fontWeight: '800' }}>{currency.code}</Text>
                      <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }} numberOfLines={1}>{currency.label}</Text>
                    </View>
                    <Text style={{ color: active ? colors.accent : colors.textSecondary, fontSize: 15, fontWeight: '900' }}>{currency.symbol}</Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function ProfileModal({ value, onSelect, onClose }: { value: KhataProfile; onSelect: (p: KhataProfile) => void; onClose: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  const { tt } = useI18n();
  const insets = useSafeAreaInsets();
  
  const profiles: { id: KhataProfile; title: string; desc: string; icon: any }[] = [
    { id: 'business', title: 'Business & Shop', desc: 'Manage sales, purchases, customers, suppliers and invoices.', icon: Wallet },
    { id: 'personal', title: 'Personal & Student', desc: 'Track daily expenses, salary, and money lent to friends.', icon: UserCircle },
    { id: 'farmer', title: 'Farmer & Agriculture', desc: 'Manage mandi sales, labor payments, and farm supplies.', icon: Target },
  ];

  return (
    <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }}>
          <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', flex: 1 }}>{tt('App Mode')}</Text>
          <AnimatedPressable onPress={onClose} scaleValue={0.9} haptic="light"><X color={colors.textMuted} size={22} /></AnimatedPressable>
        </View>
        <View style={{ padding: 20, gap: 14 }}>
          {profiles.map(p => {
            const active = p.id === value;
            const Icon = p.icon;
            return (
              <Pressable key={p.id} onPress={() => { onSelect(p.id); onClose(); }}>
                <View style={{
                  padding: 16, borderRadius: radius.card, flexDirection: 'row', alignItems: 'center', gap: 14,
                  backgroundColor: active ? colors.accent + '22' : colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                  borderWidth: active ? 1.5 : StyleSheet.hairlineWidth, borderColor: active ? colors.accent : colors.glassBorder,
                }}>
                  <Icon color={active ? colors.accent : colors.textMuted} size={28} weight={active ? 'fill' : 'duotone'} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: active ? colors.accent : colors.text, fontSize: fontSizes.body, fontWeight: '800' }}>{tt(p.title)}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, marginTop: 4 }}>{tt(p.desc)}</Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </Modal>
  );
}

export default function ExpensesApp() {
  const { colors, radius, font, fontSizes } = useTheme();
  const layout = useResponsiveLayout();
  const { tt } = useI18n();
    const [doc, setDoc] = useState<ExpensesDoc>({ txs: [], parties: [], budget: null, currency: DEFAULT_EXPENSE_CURRENCY });
  const [activeTab, setActiveTab] = useState<'dashboard' | 'parties' | 'table'>('dashboard');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const { vAction, vValue } = useLocalSearchParams<{ vAction?: string; vValue?: string }>();
  const didVoiceRef = React.useRef(false);
  useFocusEffect(
    React.useCallback(() => {
      loadExpensesDoc().then((loaded) => {
        // Voice: "add expense 500 food" / "खर्च जोड़ो 500 खाना" → ?vAction=add&vValue=…
        const a = typeof vAction === 'string' ? vAction.toLowerCase() : '';
        const text = typeof vValue === 'string' ? vValue.trim() : '';
        const loadedParties = loaded.parties || [];
        
        if (!didVoiceRef.current && a === 'add' && text) {
          didVoiceRef.current = true;
          let newTx: Transaction | null = null;
          let newParty: Party | undefined;

          try {
            // New strict JSON structure from voice-command edge function
            const data = JSON.parse(text);
            if (data.amount && data.type) {
              let partyId: string | undefined;
              if (data.partyName) {
                const existing = loadedParties.find(p => p.name.toLowerCase() === data.partyName.toLowerCase());
                if (existing) {
                  partyId = existing.id;
                } else {
                  partyId = 'party-' + Date.now().toString();
                  newParty = { id: partyId, name: data.partyName, type: ['sale', 'receipt'].includes(data.type) ? 'customer' : 'supplier' };
                }
              }
              newTx = {
                id: Date.now().toString(),
                type: data.type,
                amount: parseAmount(data.amount),
                category: data.category || 'Other',
                note: data.note || '',
                date: new Date().toISOString(),
                partyId,
              };
            }
          } catch (e) {
            // Fallback for older free-text voice inputs
            const numMatch = text.match(/\d[\d,.]*/);
            const amount = numMatch ? parseAmount(numMatch[0]) : 0;
            if (amount > 0) {
              const lower = text.toLowerCase();
              const isIncome = /\bincome|salary|freelance|gift\b|आय|वेतन|सैलरी|कमाई/.test(lower);
              const cats = isIncome ? INCOME_CATS : EXPENSE_CATS;
              const category = cats.find(c => lower.includes(c.label.toLowerCase()))?.label ?? 'Other';
              const note = text.replace(numMatch![0], '').replace(new RegExp(category, 'i'), '').replace(/\b(rupees?|rs|rupaye|dollars?)\b|रुपये|रुपए|रुपया/gi, '').trim();
              newTx = { id: Date.now().toString(), type: isIncome ? 'income' : 'expense', amount, category, note, date: new Date().toISOString() };
            }
          }

          if (newTx && newTx.amount > 0) {
            const nextParties = newParty ? [...loadedParties, newParty] : loadedParties;
            const next: ExpensesDoc = { ...loaded, txs: [newTx, ...loaded.txs], parties: nextParties };
            setDoc(next);
            void saveExpensesDoc(next);
            showToast(`${newTx.type} logged via Voice`, 'Saved');
          } else {
            setDoc(loaded);
          }
        } else {
          setDoc(loaded);
        }
      });
    }, [vAction, vValue]),
  );
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [showBudget, setShowBudget] = useState(false);
  const [showCurrency, setShowCurrency] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [filter, setFilter] = useState<'all' | TxType>('all');
  const [month, setMonth] = useState(currentMonthKey());
  const [query, setQuery] = useState('');
  const money = (amount: number) => formatPrice(amount, doc.currency);

  const txs = doc.txs || [];
  const parties = doc.parties || [];
  const searching = query.trim().length > 0;
  const q = query.trim().toLowerCase();
  const inScope = searching
    ? txs.filter(t => t.category.toLowerCase().includes(q) || t.note.toLowerCase().includes(q) || parties.find(p => p.id === t.partyId)?.name.toLowerCase().includes(q))
    : txs.filter(t => monthKey(t.date) === month);

  // Profit & Loss calculation including Khata logic
  const income = inScope.filter(t => t.type === 'income' || t.type === 'sale').reduce((s, t) => s + t.amount, 0);
  const expense = inScope.filter(t => t.type === 'expense' || t.type === 'purchase').reduce((s, t) => s + t.amount, 0);
  const balance = income - expense;
  const filtered = filter === 'all' ? inScope : inScope.filter(t => t.type === filter || (filter === 'income' && t.type === 'sale') || (filter === 'expense' && t.type === 'purchase'));

  // Spent so far this month against the budget, and where the spending went. Both were worked out and
  // then never drawn, and nothing opened the budget sheet, so a budget could not be set.
  const budget = doc.budget && !searching ? budgetStatus(doc.budget, expense, month, localDayKey()) : null;
  const topCats = searching ? [] : categoryTotals(inScope);

  const update = (next: ExpensesDoc) => { setDoc(next); saveExpensesDoc(next); };

  const addTx = (tx: Transaction, newParty?: Party) => {
    const nextParties = newParty ? [newParty, ...parties] : parties;
    const edited = txs.some(t => t.id === tx.id);
    update({ ...doc, txs: upsertTx(txs, tx), parties: nextParties });
    setMonth(monthKey(tx.date));
    showToast(edited ? tt('Entry updated') : tt('Entry added successfully'), tt('Saved'));
  };

  const deleteTx = (id: string) => {
    void confirmAction({
      title: tt('Delete?'),
      message: tt('Remove this transaction?'),
      confirmLabel: tt('Delete'),
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      update({ ...doc, txs: txs.filter(t => t.id !== id) });
    });
  };

  const doExport = async (buttonIndex: number) => {
    let content = '';
    let filename = '';
    let mimeType = 'text/csv';

    if (buttonIndex === 1) {
      content = pnlToCsv(txs);
      filename = 'echo-pnl-summary.csv';
    } else if (buttonIndex === 2) {
      content = transactionsToCsv(txs);
      filename = 'echo-expenses-raw.csv';
    } else if (buttonIndex === 3) {
      content = daybookToCsv(txs, parties);
      filename = 'echo-daybook.csv';
    } else if (buttonIndex === 4) {
      content = gstReportToCsv(txs, parties);
      filename = 'echo-gst-report.csv';
    } else if (buttonIndex === 5) {
      content = generatePdfHtml(txs, parties, doc.currency);
      filename = 'echo-statement.html';
      mimeType = 'text/html';
    }

    try {
      if (!FS.cacheDirectory) throw new Error('No cache directory');
      const path = `${FS.cacheDirectory}${filename}`;
      await FS.writeAsStringAsync(path, content);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(path, { mimeType, dialogTitle: tt('Export entries') });
      } else {
        showToast(tt('Sharing is not available on this device'), tt('Error'));
      }
    } catch (err) {
      showToast(tt('Could not export entries'), tt('Error'));
    }
  };

  const handleExport = () => {
    if (txs.length === 0) { showToast(tt('Nothing to export yet'), tt('Export')); return; }
    setShowExportMenu(true);
  };

  // Reminder, profile and currency are set once and rarely changed; they share one gear so the header
  // carries two buttons, not four.
  const HeaderBtns = (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <HeaderActionButton icon={GearSix} label={tt('Settings')} onPress={() => setShowSettings(true)} />
      <HeaderActionButton icon={Export} label={tt('Export')} onPress={handleExport} />
      <HeaderAddButton onPress={() => setShowAdd(true)} label={tt('Add entry')} />
    </View>
  );

  const profile = doc.profile || 'business';
  const terms = PROFILE_TERM[profile];

  return (
    <MiniAppShell title={tt('Money')} scrollable={false} headerRight={HeaderBtns}>
      <View style={{ flex: 1 }}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: Math.max(40, layout.bottomChromePadding) }}>
      {/* The three views, as the app's chips at the top. They were a floating
          pill bar of their own at the bottom, over where the app's tab bar sits
          (2026-11-27). */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 16 }}>
        {([
          { key: 'dashboard', label: tt('Entries') },
          { key: 'table', label: tt('Daybook') },
          { key: 'parties', label: profile === 'personal' ? tt('Friends') : tt('Parties') },
        ] as const).map(({ key, label }) => (
          <MiniChip key={key} accent={colors.accent} label={label} active={activeTab === key} onPress={() => setActiveTab(key)} />
        ))}
      </ScrollView>
      {activeTab === 'parties' && (
        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, paddingHorizontal: 4 }}>
            <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800' }}>{tt('Directory')}</Text>
          </View>
          {parties.length === 0 ? (
            <MiniEmptyState accent={colors.accent} icon={<Users color={colors.textMuted} size={48} weight="duotone" />} title={tt('No People yet')} subtitle={tt(terms.addParty)} />
          ) : (
            parties.map(party => {
              // Calculate party balance: (Sales + Receipts) vs (Purchases + Payments)
              // Receivable = Sales - Receipts
              // Payable = Purchases - Payments
              const partyTxs = txs.filter(t => t.partyId === party.id);
              let balance = 0;
              for (const t of partyTxs) {
                if (t.type === 'sale') balance += t.amount;
                if (t.type === 'receipt') balance -= t.amount;
                if (t.type === 'purchase') balance -= t.amount; // payable
                if (t.type === 'payment') balance += t.amount; // reduces payable
              }
              const isReceivable = balance > 0;
              const isSettled = balance === 0;
              
              return (
                <GlassPanel key={party.id} variant="medium" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', padding: 16, gap: 14 }} style={{ marginBottom: 10 }}>
                  <View style={{ width: 48, height: 48, borderRadius: radius.full, backgroundColor: party.type === 'customer' ? colors.success + '22' : colors.warning + '22', alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: party.type === 'customer' ? colors.success : colors.warning, fontSize: fontSizes.body, fontWeight: '900' }}>{party.name.charAt(0).toUpperCase()}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '800' }}>{party.name}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }}>{tt(party.type === 'customer' ? terms.customer : terms.supplier)} · {partyTxs.length} {tt('entries')}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ color: isSettled ? colors.textMuted : isReceivable ? colors.success : colors.danger, fontSize: fontSizes.body, fontWeight: '900' }}>
                      {money(Math.abs(balance))}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', marginTop: 2 }}>
                      {isSettled ? tt('Settled') : isReceivable ? tt(terms.receivable) : tt(terms.payable)}
                    </Text>
                  </View>
                </GlassPanel>
              );
            })
          )}
        </View>
      )}

      {activeTab === 'dashboard' && (
        <Animated.View entering={FadeInUp.duration(300)}>
          {/* This month's balance. It was a green-to-grey gradient card (red when
              in loss) with white text, income under a down arrow and spending
              under an up arrow, which read backwards (2026-11-27). */}
          <View style={{ marginBottom: 20, padding: 20, borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4, gap: 4 }}>
              {!searching ? (
                <Pressable onPress={() => setMonth(m => shiftMonth(m, -1))} hitSlop={10} accessibilityRole="button" accessibilityLabel={tt('Previous month')}>
                  <CaretLeft color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
                </Pressable>
              ) : null}
              <Text style={{ flex: 1, color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>
                {searching ? tt('Matching entries') : `${balance >= 0 ? tt('Profit') : tt('Loss')} · ${monthLabel(month)}`}
              </Text>
              {!searching ? (
                <Pressable disabled={month >= currentMonthKey()} onPress={() => setMonth(m => shiftMonth(m, 1))} hitSlop={10} accessibilityRole="button" accessibilityLabel={tt('Next month')} style={{ opacity: month >= currentMonthKey() ? 0.25 : 1 }}>
                  <CaretRight color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
                </Pressable>
              ) : null}
            </View>
            <Text style={{ color: balance < 0 ? colors.danger : colors.text, fontSize: 40, ...font.displayBlack, letterSpacing: -1 }}>
              {balance < 0 ? '-' : ''}{money(Math.abs(balance))}
            </Text>
            <View style={{ flexDirection: 'row', marginTop: 18, gap: 16 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600', marginBottom: 2 }}>{tt('Money in')}</Text>
                <Text style={{ color: income > 0 ? colors.success : colors.text, fontSize: 20, fontWeight: '800' }}>{income > 0 ? '+' : ''}{money(income)}</Text>
              </View>
              <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: colors.glassBorder }} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600', marginBottom: 2 }}>{tt('Money out')}</Text>
                <Text style={{ color: colors.text, fontSize: 20, fontWeight: '800' }}>{expense > 0 ? '-' : ''}{money(expense)}</Text>
              </View>
            </View>
          </View>

          {/* Budget: how much of it is spent, and what is left per day. */}
          {!searching ? (
            <Pressable onPress={() => setShowBudget(true)} accessibilityRole="button" accessibilityLabel={tt('Monthly Budget')} style={{ marginBottom: 20 }}>
              <View style={{ padding: 16, borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder }}>
                {budget ? (
                  <>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
                      <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '800' }}>{tt('Monthly Budget')}</Text>
                      <Text style={{ color: budget.over ? colors.danger : colors.textMuted, fontSize: fontSizes.small, fontWeight: '700' }}>
                        {money(budget.spent)} / {money(budget.budget)}
                      </Text>
                    </View>
                    <View style={{ height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }}>
                      <View style={{ height: '100%', width: `${budget.pct}%`, borderRadius: 4, backgroundColor: budget.over ? colors.danger : budget.pct >= 80 ? colors.warning : colors.accent }} />
                    </View>
                    <Text style={{ color: budget.over ? colors.danger : colors.textMuted, fontSize: fontSizes.meta, marginTop: 8 }}>
                      {budget.over
                        ? `${money(Math.abs(budget.remaining))} ${tt('over budget')}`
                        : budget.daysLeft > 0
                          ? `${money(budget.remaining)} ${tt('left')} · ${money(budget.perDay)} ${tt('a day for')} ${budget.daysLeft} ${budget.daysLeft === 1 ? tt('day') : tt('days')}`
                          : `${money(budget.remaining)} ${tt('left')}`}
                    </Text>
                  </>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Gauge color={colors.accent} size={ICON_SIZE.md} weight="bold" />
                    <Text style={{ flex: 1, color: colors.textSecondary, fontSize: fontSizes.label, fontWeight: '600' }}>{tt('Set a monthly budget')}</Text>
                    <CaretRight color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
                  </View>
                )}
              </View>
            </Pressable>
          ) : null}

          {/* Where the month's money went. */}
          {topCats.length > 0 ? (
            <View style={{ marginBottom: 20, padding: 16, borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, gap: 12 }}>
              <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '800' }}>{tt('Where it went')}</Text>
              {topCats.map(c => (
                <View key={c.category} style={{ gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <MoneyCategoryIcon category={c.category} color={colors.textMuted} size={14} />
                    <Text style={{ flex: 1, color: colors.text, fontSize: fontSizes.small, fontWeight: '600' }}>{tt(c.category)}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '700' }}>{money(c.amount)} · {Math.round(c.share * 100)}%</Text>
                  </View>
                  <View style={{ height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }}>
                    <View style={{ height: '100%', width: `${Math.max(3, Math.round(c.share * 100))}%`, borderRadius: 3, backgroundColor: colors.accent }} />
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {/* Search */}
          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }} style={{ marginBottom: 18 }}>
            <MagnifyingGlass color={colors.textMuted} size={18} />
            <TextInput
              value={query} onChangeText={setQuery}
              placeholder={tt('Search entries...')}
              placeholderTextColor={colors.textMuted}
              style={{ flex: 1, color: colors.text, fontSize: fontSizes.body, paddingHorizontal: 12, paddingVertical: 16, fontWeight: '500' }}
            />
            {searching ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8}><X color={colors.textMuted} size={18} /></Pressable>
            ) : null}
          </GlassPanel>

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, paddingHorizontal: 4 }}>
            <Text style={{ color: colors.text, fontSize: fontSizes.title, fontWeight: '800', letterSpacing: -0.2 }}>{tt('Recent activity')}</Text>
          </View>





      {/* Filter tabs */}
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', padding: 4 }} style={{ marginBottom: 14 }}>
        {(['all', 'income', 'expense'] as const).map(f => (
          <Pressable key={f} onPress={() => setFilter(f)} style={{ flex: 1 }}>
            <View style={{ paddingVertical: 10, borderRadius: radius.md, alignItems: 'center', backgroundColor: filter === f ? (f === 'income' ? colors.success : f === 'expense' ? colors.danger : colors.accent) : 'transparent' }}>
              <Text style={{ color: filter === f ? colors.bgPure : colors.textMuted, fontWeight: '700', fontSize: fontSizes.small, textTransform: 'capitalize' }}>
                {f === 'income' ? tt('Got') : f === 'expense' ? tt('Gave') : tt('All')}
              </Text>
            </View>
          </Pressable>
        ))}
      </GlassPanel>

      {/* Transactions */}
      {filtered.length === 0 && (
        <MiniEmptyState
          accent={colors.accent}
          icon={<Wallet color={colors.textMuted} size={48} weight="duotone" />}
          title={searching ? tt('No matches') : `${tt('Nothing in')} ${monthLabel(month)}`}
          subtitle={searching ? tt('Try a different search or category.') : tt('Add your first entry with the + button.')}
        />
      )}

      {filtered.map((tx, i) => {
        const p = parties.find(p => p.id === tx.partyId);
        const title = p ? p.name : tx.category;
        const iconColor = (tx.type === 'income' || tx.type === 'sale' || tx.type === 'receipt') ? colors.success : colors.danger;
        return (
          <Animated.View key={tx.id} entering={FadeInDown.delay(Math.min(i, 8) * 40).duration(220)} style={{ marginBottom: 10 }}>
            <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', alignItems: 'center', padding: 16, gap: 14 }}>
              <View style={{ width: 48, height: 48, borderRadius: radius.card, backgroundColor: iconColor + '18', borderWidth: 1, borderColor: iconColor + '33', alignItems: 'center', justifyContent: 'center' }}>
                {tx.invoiceNo ? <FileText color={iconColor} size={ICON_SIZE.md} weight="fill" /> : <MoneyCategoryIcon category={tx.category} color={iconColor} size={20} />}
              </View>
              <Pressable onPress={() => setEditing(tx)} accessibilityRole="button" accessibilityLabel={`${tt('Edit')} ${tt(title)}`} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700' }}>{tt(title)}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }} numberOfLines={1}>
                    {new Date(tx.date).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {tx.type.toUpperCase()} {tx.invoiceNo ? `· ${tx.invoiceNo}` : ''} {tx.note ? `· ${tx.note}` : ''}
                  </Text>
                </View>
                <Text style={{ color: iconColor, fontSize: 17, fontWeight: '800' }}>
                  {iconColor === colors.success ? '+' : '-'}{money(tx.amount)}
                </Text>
              </Pressable>
              <AnimatedPressable onPress={() => deleteTx(tx.id)} scaleValue={0.85} haptic="light">
                <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
              </AnimatedPressable>
            </GlassPanel>
          </Animated.View>
        );
      })}

      </Animated.View>
      )}

      {activeTab === 'table' && (
        <Animated.View entering={FadeInUp.duration(300)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, paddingHorizontal: 4 }}>
            <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800' }}>{tt('Daybook (Live Table)')}</Text>
          </View>
          
          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ paddingVertical: 16 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ paddingHorizontal: 20 }}>
                {/* Header */}
                <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.glassBorder, paddingBottom: 12, marginBottom: 8, width: 620 }}>
                   <Text style={{ width: 100, color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '800', letterSpacing: 0.5 }}>{tt('DATE')}</Text>
                   <Text style={{ width: 180, color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '800', letterSpacing: 0.5 }}>{tt('PARTICULARS')}</Text>
                   <Text style={{ width: 100, color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '800', letterSpacing: 0.5 }}>{tt('VCH TYPE')}</Text>
                   <Text style={{ width: 120, color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '800', textAlign: 'right', letterSpacing: 0.5 }}>{tt('IN (+)')}</Text>
                   <Text style={{ width: 120, color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '800', textAlign: 'right', letterSpacing: 0.5 }}>{tt('OUT (-)')}</Text>
                </View>

                {txs.length === 0 ? (
                  <View style={{ paddingVertical: 40, width: 620, alignItems: 'center' }}>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.label }}>{tt('No entries to display')}</Text>
                  </View>
                ) : null}

                {/* Rows */}
                {txs.map((tx, idx) => {
                  const isOut = tx.type === 'expense' || tx.type === 'purchase' || tx.type === 'payment';
                  const p = parties.find(party => party.id === tx.partyId);
                  const particulars = p ? p.name : tx.category;
                  
                  // Use formatDate, handling potential issues cleanly
                  let dateStr = tx.date;
                  try {
                    dateStr = formatDate(tx.date).split(',')[0];
                  } catch { /* ignore */ }

                  return (
                    <View key={tx.id} style={{ flexDirection: 'row', paddingVertical: 14, borderBottomWidth: idx === txs.length - 1 ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder, width: 620, alignItems: 'center' }}>
                      <Text style={{ width: 100, color: colors.text, fontSize: fontSizes.small, fontWeight: '600' }}>{dateStr}</Text>
                      <View style={{ width: 180 }}>
                        <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '700' }} numberOfLines={1}>{particulars}</Text>
                        {tx.note || tx.invoiceNo ? (
                          <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 2 }} numberOfLines={1}>
                            {tx.invoiceNo ? `#${tx.invoiceNo} ` : ''}{tx.note}
                          </Text>
                        ) : null}
                      </View>
                      <View style={{ width: 100 }}>
                        <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.sm, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }}>
                          <Text style={{ color: colors.text, fontSize: 10, fontWeight: '700', textTransform: 'uppercase' }}>{tx.type}</Text>
                        </View>
                      </View>
                      <Text style={{ width: 120, color: !isOut ? colors.success : colors.textMuted, fontSize: fontSizes.label, fontWeight: !isOut ? '800' : '500', textAlign: 'right' }}>{!isOut ? money(tx.amount) : '-'}</Text>
                      <Text style={{ width: 120, color: isOut ? colors.danger : colors.textMuted, fontSize: fontSizes.label, fontWeight: isOut ? '800' : '500', textAlign: 'right' }}>{isOut ? money(tx.amount) : '-'}</Text>
                    </View>
                  );
                })}
              </View>
            </ScrollView>
          </GlassPanel>
        </Animated.View>
      )}
      </ScrollView>

      </View>

      {showAdd && <AddModal profile={profile} currency={doc.currency} parties={parties} onAdd={addTx} onClose={() => setShowAdd(false)} />}
      {editing && <AddModal profile={profile} currency={doc.currency} parties={parties} initial={editing} onAdd={addTx} onClose={() => setEditing(null)} />}
      {showBudget && <BudgetModal budget={doc.budget} currency={doc.currency} onSave={b => update({ ...doc, budget: b })} onClose={() => setShowBudget(false)} />}
      {showCurrency && <CurrencyModal value={doc.currency} onSelect={currency => update({ ...doc, currency })} onClose={() => setShowCurrency(false)} />}
      {showProfile && <ProfileModal value={profile} onSelect={p => update({ ...doc, profile: p })} onClose={() => setShowProfile(false)} />}
      <ActionSheet
        visible={showSettings}
        onClose={() => setShowSettings(false)}
        title={tt('Settings')}
        actions={[
          {
            key: 'reminder',
            label: `${tt('Daily reminder')}: ${doc.reminders ? tt('On') : tt('Off')}`,
            icon: <Bell color={colors.accent} size={18} weight={doc.reminders ? 'fill' : 'bold'} />,
            onPress: () => {
              const next = !doc.reminders;
              update({ ...doc, reminders: next });
              showToast(next ? tt('Daily reminder on') : tt('Daily reminder off'));
            },
          },
          { key: 'budget', label: `${tt('Monthly Budget')}: ${doc.budget ? money(doc.budget) : tt('Off')}`, icon: <Gauge color={colors.accent} size={18} weight="bold" />, onPress: () => setShowBudget(true) },
          { key: 'profile', label: `${tt('Profile')}: ${profile === 'personal' ? tt('Personal') : profile === 'farmer' ? tt('Farmer') : tt('Business')}`, icon: <UserCircle color={colors.accent} size={18} weight="bold" />, onPress: () => setShowProfile(true) },
          { key: 'currency', label: `${tt('Currency')}: ${doc.currency}`, icon: <HandCoins color={colors.accent} size={18} weight="bold" />, onPress: () => setShowCurrency(true) },
        ]}
      />
      <ExportModal visible={showExportMenu} onClose={() => setShowExportMenu(false)} onExport={doExport} />
    </MiniAppShell>
  );
}
