import React, { useMemo, useState, useEffect } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, Modal } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { CheckCircle, CircleDashed, Plus, ShoppingCart, Trash, ListDashes, Tag, Lightning, CaretDown, PencilSimple } from 'phosphor-react-native';
import Animated, { FadeInDown, FadeOutUp, Layout } from 'react-native-reanimated';
import { tap } from '../../lib/ui/haptics';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { BottomSheet } from '../../components/common/BottomSheet';
import { EmptyState } from '../../components/common/EmptyState';
import { Button } from '../../components/ui/Button';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { MiniChip, MiniStatCard } from '../../components/mini-apps/MiniKit';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { useTheme } from '../../lib/ui/theme';
import { showToast } from '../../components/ui/Toast';
import {
  SHOPPING_CATEGORIES, FREQUENT_ITEMS, ShoppingItem, ShoppingListInfo,
  loadShoppingData, saveShoppingData, shoppingStats,
  findOpenDuplicate, uniqueListName, renameList, deleteList,
} from '../../lib/mini-apps/shoppingList';
import { ttx } from '../../lib/i18n/i18n';
import { emit } from '../../lib/minilink/queue';
import { drainMiniLink, undoFact } from '../../lib/minilink/drain';
import { hasApplied } from '../../lib/minilink/ledger';
import { shouldEmitPurchase, describePostDrain, describeUndo, purchaseAmount } from '../../lib/minilink/rules';
import { defaultCurrency, getCurrencySymbol } from '../../lib/mini-apps/currency';
import { loadExpensesDoc } from '../../lib/mini-apps/expenses';
import { BackButton } from '../../components/ui/BackButton';
import { confirmAction } from '../../lib/ui/confirm';
import { ACTION_AFTER_CLOSE_MS } from '../../components/common/ActionSheet';
import { parseAmount } from '../../lib/mini-apps/amount';

// Money shows in the currency chosen in Expenses, which is where checked-off
// items are logged; the device region's (INR fallback) until that loads.
const DEFAULT_CUR = getCurrencySymbol(defaultCurrency());

/**
 * Reverse a delivered purchase fact and report honestly if it didn't happen.
 *
 * Neither half of this can be dropped. `undoFact` resolves false when there is
 * no live ledger row to reverse, and the delete underneath it writes to storage
 * and can reject — so firing this off and letting the toast dismiss would tell
 * the user their expense was removed when it may still be on their books. Same
 * rule the drain path already follows: never claim a money write happened.
 */
function runUndo(factId: string): void {
  void undoFact(factId)
    .then((reversed) => {
      const message = describeUndo(reversed ? 'reversed' : 'nothing-to-undo');
      if (message) showToast(ttx(message), '');
    })
    .catch(() => {
      const message = describeUndo('failed');
      if (message) showToast(ttx(message), '');
    });
}

export default function ShoppingListScreen() {
  const { colors, radius, fontSizes } = useTheme();
  const accent = colors.accent;
  
  const [lists, setLists] = useState<ShoppingListInfo[]>([]);
  const [items, setItems] = useState<ShoppingItem[]>([]);
  const [currentListId, setCurrentListId] = useState<string>('default');
  
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [price, setPrice] = useState('');
  const [category, setCategory] = useState('Produce');
  const [filter, setFilter] = useState('All');
  const [cur, setCur] = useState(DEFAULT_CUR);
  
  const [isAdding, setIsAdding] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [showListSelector, setShowListSelector] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [newListName, setNewListName] = useState('');

  const { vAction, vValue } = useLocalSearchParams<{ vAction?: string; vValue?: string }>();
  const didVoiceRef = React.useRef(false);

  useFocusEffect(React.useCallback(() => {
    loadExpensesDoc().then(doc => setCur(getCurrencySymbol(doc.currency))).catch(() => {});
  }, []));

  useFocusEffect(React.useCallback(() => {
    loadShoppingData().then((loaded) => {
      setLists(loaded.lists);
      const a = typeof vAction === 'string' ? vAction.toLowerCase() : '';
      const text = typeof vValue === 'string' ? vValue.trim() : '';
      
      let initialListId = loaded.lists.length > 0 ? loaded.lists[0].id : 'default';
      setCurrentListId(initialListId);
      
      if (!didVoiceRef.current && a === 'add' && text) {
        didVoiceRef.current = true;
        const nextItems: ShoppingItem[] = [{
          id: `${Date.now()}`, listId: initialListId, name: text, quantity: '1', price: 0, category: 'Produce',
          checked: false, createdAt: new Date().toISOString(),
        }, ...loaded.items];
        setItems(nextItems);
        void saveShoppingData(loaded.lists, nextItems);
        showToast('Item added', 'Shopping');
      } else {
        setItems(loaded.items);
      }
    }).catch(() => {
      setLists([]);
      setItems([]);
    });
  }, [vAction, vValue]));

  const currentList = useMemo(() => lists.find(l => l.id === currentListId) || lists[0], [lists, currentListId]);
  const listItems = useMemo(() => items.filter(i => i.listId === currentListId), [items, currentListId]);
  
  const stats = useMemo(() => shoppingStats(listItems), [listItems]);
  const categories = useMemo(() => ['All', ...SHOPPING_CATEGORIES], []);
  const visible = useMemo(() => {
    return filter === 'All' ? listItems : listItems.filter(item => item.category === filter);
  }, [filter, listItems]);

  const updateItems = (next: ShoppingItem[]) => {
    setItems(next);
    void saveShoppingData(lists, next);
  };

  const add = () => {
    const clean = name.trim();
    if (!clean) return;
    if (findOpenDuplicate(items, currentListId, clean)) {
      showToast(ttx('Already on your list'), 'Shopping');
      return;
    }
    tap('medium');
    const parsedPrice = parseAmount(price);
    
    updateItems([{
      id: `${Date.now()}`,
      listId: currentListId,
      name: clean,
      quantity: quantity.trim() || '1',
      price: parsedPrice,
      category,
      checked: false,
      createdAt: new Date().toISOString(),
    }, ...items]);
    setName('');
    setQuantity('1');
    setPrice('');
    setIsAdding(false);
    showToast('Item added', 'Shopping');
  };
  
  const addFrequent = (freqItem: any) => {
    if (findOpenDuplicate(items, currentListId, freqItem.name)) {
      showToast(ttx('Already on your list'), 'Shopping');
      return;
    }
    tap('success');
    updateItems([{
      id: `${Date.now()}`,
      listId: currentListId,
      name: freqItem.name,
      quantity: '1',
      price: freqItem.price,
      category: freqItem.category,
      checked: false,
      createdAt: new Date().toISOString(),
    }, ...items]);
    showToast(`${freqItem.name} added`, 'Shopping');
    setShowScanner(false);
  };

  const toggle = (item: ShoppingItem) => {
    tap('light');
    const nextChecked = !item.checked;
    updateItems(items.map(row => row.id === item.id ? { ...row, checked: nextChecked } : row));

    if (!shouldEmitPurchase(item, nextChecked)) return;

    // Fire-and-forget: emit() never throws, and the drain is not awaited, so a
    // slow or failing delivery cannot make the checkbox feel laggy.
    const fact = emit('purchase', 'shopping-list', item.id, {
      label: item.name,
      amount: purchaseAmount(item),
      category: item.category,
    });
    if (!fact) return;

    void drainMiniLink()
      .then(() => {
        // The drain resolving doesn't mean THIS fact landed — it swallows
        // per-fact failures so one bad fact can't block the rest. Check the
        // ledger before telling the user money was logged.
        const { message, showUndo } = describePostDrain(hasApplied(fact.id));
        showToast(
          ttx(message),
          '',
          showUndo ? { label: ttx('Undo'), onPress: () => { runUndo(fact.id); } } : undefined,
        );
      })
      .catch(() => {
        // Defence in depth: the UI must never depend on the drain's internal
        // discipline. The fact is still queued and will retry on next drain.
        showToast(ttx("Couldn't log to Expenses yet"), '');
      });
  };

  // Apply against the latest items, so an Undo pressed after other edits does not roll those back.
  const updateLatest = (change: (prev: ShoppingItem[]) => ShoppingItem[]) => {
    setItems(prev => {
      const next = change(prev);
      void saveShoppingData(lists, next);
      return next;
    });
  };

  const remove = (item: ShoppingItem) => {
    tap('medium');
    updateItems(items.filter(row => row.id !== item.id));
    showToast(ttx('Item removed'), '', {
      label: ttx('Undo'),
      onPress: () => updateLatest(prev => prev.some(row => row.id === item.id) ? prev : [item, ...prev]),
    });
  };

  const clearChecked = () => {
    const gone = items.filter(item => item.listId === currentListId && item.checked);
    if (gone.length === 0) return;
    tap('success');
    updateItems(items.filter(item => item.listId !== currentListId || !item.checked));
    showToast(`${gone.length} ${ttx('checked items cleared')}`, '', {
      label: ttx('Undo'),
      onPress: () => updateLatest(prev => [...gone.filter(g => !prev.some(row => row.id === g.id)), ...prev]),
    });
  };
  
  const createNewList = () => {
    const newList: ShoppingListInfo = {
      id: `list_${Date.now()}`,
      name: uniqueListName(lists, newListName),
      createdAt: new Date().toISOString()
    };
    const nextLists = [...lists, newList];
    setLists(nextLists);
    setCurrentListId(newList.id);
    void saveShoppingData(nextLists, items);
    setNewListName('');
    setShowListSelector(false);
  };

  const commitRename = () => {
    if (!renamingId) return;
    const nextLists = renameList(lists, renamingId, renameText);
    setLists(nextLists);
    void saveShoppingData(nextLists, items);
    setRenamingId(null);
  };

  const removeList = (list: ShoppingListInfo) => {
    // The list sheet is a modal, and iOS drops a second modal presented over one that is still on screen: close
    // it, then ask. (Tapping the bin used to do nothing at all.)
    setShowListSelector(false);
    setTimeout(() => askDeleteList(list), ACTION_AFTER_CLOSE_MS);
  };

  const askDeleteList = (list: ShoppingListInfo) => {
    void confirmAction({
      title: ttx('Delete list?'),
      message: ttx('Its items go with it. This cannot be undone.'),
      confirmLabel: ttx('Delete'),
      destructive: true,
    }).then(confirmed => {
      if (!confirmed) return;
      const next = deleteList(lists, items, list.id);
      setLists(next.lists);
      setItems(next.items);
      if (currentListId === list.id) setCurrentListId(next.lists[0]?.id ?? 'default');
      void saveShoppingData(next.lists, next.items);
    });
  };

  return (
    <MiniAppShell title={ttx("Shopping")} headerRight={<HeaderAddButton onPress={() => { tap('medium'); setIsAdding(true); }} label={ttx("Add item")} />}>
      
      {/* Header with List Selector */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <AnimatedPressable onPress={() => { tap('selection'); setShowListSelector(true); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: fontSizes.heading, fontWeight: '900', color: colors.text }}>
            {currentList?.name || 'My List'}
          </Text>
          <CaretDown color={colors.textMuted} size={ICON_SIZE.lg} weight="bold" />
        </AnimatedPressable>
        <AnimatedPressable onPress={() => { tap('selection'); setShowScanner(true); }} accessibilityRole="button" accessibilityLabel={ttx('Quick add')} style={{ width: 44, height: 44, borderRadius: radius.full, backgroundColor: `${accent}15`, alignItems: 'center', justifyContent: 'center' }}>
          <Lightning color={accent} size={22} weight="duotone" />
        </AnimatedPressable>
      </View>

      {/* Totals, "Clear" and the category filter mean nothing on an empty list. */}
      {listItems.length > 0 && (<>
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 20 }} style={{ marginBottom: 24 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <View>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 }}>{ttx('Est. Total')}</Text>
            <Text style={{ color: colors.text, fontSize: 36, fontWeight: '900', marginTop: 4 }}>{cur}{stats.cost.toFixed(stats.cost % 1 ? 2 : 0)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 }}>{ttx('Remaining')}</Text>
            <Text style={{ color: accent, fontSize: 36, fontWeight: '900', marginTop: 4 }}>{stats.remaining}</Text>
          </View>
        </View>
        
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <MiniStatCard value={`${stats.checked}`} label={ttx("Checked")} accent={colors.success} />
          <AnimatedPressable onPress={clearChecked} scaleValue={0.95} haptic="medium" style={{ flex: 1 }}>
            <View style={{ flex: 1, borderRadius: radius.lg, paddingVertical: 12, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Trash color={colors.textMuted} size={ICON_SIZE.md} />
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '800' }}>{ttx("Clear")}</Text>
            </View>
          </AnimatedPressable>
        </View>
      </GlassPanel>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <Text style={{ fontSize: fontSizes.title, fontWeight: '800', color: colors.text }}>{ttx('Items')}</Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 16, marginBottom: 8 }}>
        {categories.map(item => (
          <MiniChip key={item} accent={accent} label={item} active={filter === item} onPress={() => { tap('selection'); setFilter(item); }} />
        ))}
      </ScrollView>
      </>)}

      <View style={{ gap: 12, paddingBottom: 100 }}>
        {visible.map(item => (
          <Animated.View key={item.id} layout={Layout.springify().mass(0.5)} entering={FadeInDown} exiting={FadeOutUp}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <Pressable onPress={() => toggle(item)} hitSlop={12}>
                  {item.checked ? <CheckCircle color={colors.success} size={ICON_SIZE.xl} weight="fill" /> : <CircleDashed color={colors.textMuted} size={ICON_SIZE.xl} />}
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: item.checked ? colors.textMuted : colors.text, fontSize: 17, fontWeight: '800', textDecorationLine: item.checked ? 'line-through' : 'none' }}>
                    {item.name}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                    <Tag color={colors.textMuted} size={ICON_SIZE.xs} weight="fill" />
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>{item.category}</Text>
                    <Text style={{ color: colors.glassBorder, fontSize: fontSizes.small }}>•</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSizes.small, fontWeight: '600' }}>Qty: {item.quantity}</Text>
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end', justifyContent: 'center' }}>
                  {item.price > 0 && (
                    <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '800', marginBottom: 4 }}>
                      {cur}{(item.price * (parseFloat(item.quantity) || 1)).toFixed(2)}
                    </Text>
                  )}
                  <Pressable onPress={() => remove(item)} hitSlop={12} style={{ padding: 4, backgroundColor: colors.inputBg, borderRadius: radius.md }}>
                    <Trash color={colors.textMuted} size={ICON_SIZE.sm} />
                  </Pressable>
                </View>
              </View>
            </GlassPanel>
          </Animated.View>
        ))}
        {visible.length === 0 && !isAdding && (
          <EmptyState
            icon={<ShoppingCart color={colors.textMuted} size={40} weight="duotone" />}
            title={ttx("List is empty")}
            subtitle={ttx("Tap + to add your first item.")}
          />
        )}
      </View>


      {/* The add-item sheet */}
      <BottomSheet visible={isAdding} onClose={() => setIsAdding(false)} form>
      <Text style={{ fontSize: 22, fontWeight: '900', color: colors.text, marginBottom: 16 }}>{ttx("Add New Item")}</Text>
      
      <TextInput
        value={name} onChangeText={setName}
        placeholder={ttx("What do you need?")} placeholderTextColor={colors.textMuted}
        style={{ color: colors.text, fontSize: fontSizes.title, fontWeight: '700', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.glassBorder, marginBottom: 16 }}
        autoFocus
      />
      <View style={{ flexDirection: 'row', gap: 16, marginBottom: 16 }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.glassBorder }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.body, fontWeight: '600' }}>{ttx('Qty:')} </Text>
          <TextInput value={quantity} onChangeText={setQuantity} style={{ flex: 1, color: colors.text, fontSize: 18, fontWeight: '700', paddingVertical: 12 }} keyboardType="numbers-and-punctuation" />
        </View>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.glassBorder }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.body, fontWeight: '700', marginRight: 4 }}>{cur}</Text>
          <TextInput value={price} onChangeText={setPrice} placeholder="0.00" placeholderTextColor={colors.textMuted} style={{ flex: 1, color: colors.text, fontSize: 18, fontWeight: '700', paddingVertical: 12 }} keyboardType="decimal-pad" />
        </View>
      </View>
      
      <Text style={{ fontSize: fontSizes.body, fontWeight: '700', color: colors.text, marginBottom: 8 }}>{ttx('Category')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 8, marginBottom: 16 }}>
        {SHOPPING_CATEGORIES.map(item => (
          <MiniChip key={item} accent={accent} label={item} active={category === item} onPress={() => { tap('selection'); setCategory(item); }} />
        ))}
      </ScrollView>
      
      <Button label={ttx("Save Item")} onPress={add} size="large" fullWidth />
      </BottomSheet>

      {/* List Selector */}
      <BottomSheet visible={showListSelector} onClose={() => setShowListSelector(false)}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <Text style={{ fontSize: 24, fontWeight: '900', color: colors.text }}>{ttx('Your Lists')}</Text>
        <Pressable onPress={() => setShowListSelector(false)} style={{ padding: 8, backgroundColor: colors.surface, borderRadius: radius.lg }}>
          <Text style={{ color: colors.text, fontWeight: '800' }}>{ttx('Done')}</Text>
        </Pressable>
      </View>
      
      <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 12 }}>
        {lists.map(list => {
          const isActive = list.id === currentListId;
          return (
            <AnimatedPressable
              key={list.id}
              onPress={() => {
                tap('selection');
                setCurrentListId(list.id);
                setShowListSelector(false);
              }}
              style={{
                flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: radius.lg,
                backgroundColor: isActive ? `${accent}15` : colors.surface,
                borderWidth: 2, borderColor: isActive ? accent : 'transparent'
              }}
            >
              <ListDashes color={isActive ? accent : colors.textMuted} size={ICON_SIZE.lg} weight="duotone" />
              {renamingId === list.id ? (
                <TextInput
                  value={renameText}
                  onChangeText={setRenameText}
                  onSubmitEditing={commitRename}
                  onBlur={commitRename}
                  autoFocus
                  selectTextOnFocus
                  returnKeyType="done"
                  style={{ flex: 1, marginLeft: 16, fontSize: 18, fontWeight: '800', color: colors.text, paddingVertical: 0 }}
                />
              ) : (
                <Text style={{ flex: 1, marginLeft: 16, fontSize: 18, fontWeight: '800', color: isActive ? accent : colors.text }}>
                  {list.name}
                </Text>
              )}
              <Pressable onPress={() => { setRenamingId(list.id); setRenameText(list.name); }} hitSlop={10} accessibilityRole="button" accessibilityLabel={ttx('Rename list')} style={{ paddingHorizontal: 8 }}>
                <PencilSimple color={colors.textMuted} size={ICON_SIZE.md} />
              </Pressable>
              {lists.length > 1 ? (
                <Pressable onPress={() => removeList(list)} hitSlop={10} accessibilityRole="button" accessibilityLabel={ttx('Delete list')} style={{ paddingHorizontal: 8 }}>
                  <Trash color={colors.textMuted} size={ICON_SIZE.md} />
                </Pressable>
              ) : null}
              {isActive && <CheckCircle color={accent} size={ICON_SIZE.lg} weight="fill" />}
            </AnimatedPressable>
          );
        })}
      </ScrollView>
      
      <TextInput
        value={newListName}
        onChangeText={setNewListName}
        placeholder={ttx('Name the new list')}
        placeholderTextColor={colors.textMuted}
        returnKeyType="done"
        onSubmitEditing={createNewList}
        style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '700', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.glassBorder, marginTop: 16 }}
      />
      <Button label={ttx("Create New List")} onPress={createNewList} leftIcon={Plus} size="large" fullWidth style={{ marginTop: 12 }} />
      </BottomSheet>

      {/* Scanner / Frequent Items Modal */}
      <Modal visible={showScanner} transparent animationType="slide">
        <View style={{ flex: 1, backgroundColor: colors.bg }}>
          <View style={{ paddingTop: 60, paddingHorizontal: 20, paddingBottom: 20, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.glassBorder }}>
            <BackButton onPress={() => setShowScanner(false)} label="Close" />
            <Text style={{ fontSize: 24, fontWeight: '900', color: colors.text, flex: 1 }}>{ttx('Quick add')}</Text>
          </View>
          
          <ScrollView contentContainerStyle={{ padding: 20, gap: 24 }}>
            <View>
              <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 12 }}>{ttx('Frequent Items')}</Text>
              <View style={{ gap: 12 }}>
                {FREQUENT_ITEMS.map((item, idx) => (
                  <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: radius.lg, backgroundColor: colors.surface }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>{item.name}</Text>
                      <Text style={{ fontSize: fontSizes.label, fontWeight: '600', color: colors.textMuted, marginTop: 4 }}>{item.category}</Text>
                    </View>
                    <AnimatedPressable onPress={() => addFrequent(item)} style={{ paddingVertical: 10, paddingHorizontal: 16, backgroundColor: accent, borderRadius: radius.lg }}>
                      <Text style={{ color: colors.bgPure, fontWeight: '800' }}>{ttx('Add')}</Text>
                    </AnimatedPressable>
                  </View>
                ))}
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

    </MiniAppShell>
  );
}
