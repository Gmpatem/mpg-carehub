import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Home, Package, Tag, UserPlus, Wallet } from 'lucide-react'
import { ActionBar } from '@/components/shared/ActionBar'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { DayColumns } from '@/components/shared/DayColumns'
import { EmptyState } from '@/components/shared/EmptyState'
import {
  EntryTable,
  type EntryTableColumn,
  type EntryTableRowState,
} from '@/components/shared/EntryTable'
import { ErrorState } from '@/components/shared/ErrorState'
import {
  createFeedbackStore,
  FeedbackViewport,
} from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { Fold } from '@/components/shared/Fold'
import { HomePage } from '@/components/shared/HomePage'
import { HospitalMark } from '@/components/shared/HospitalMark'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { MethodTiles } from '@/components/shared/MethodTiles'
import { Money } from '@/components/shared/Money'
import { MoneyBar } from '@/components/shared/MoneyBar'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { OfficeLinks } from '@/components/shared/OfficeLinks'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { ComputerCard } from '@/components/shared/ComputerCard'
import { ValueBars } from '@/components/shared/ValueBars'
import { OfficeExecutive } from '@/components/shared/OfficeExecutive'
import { OfficeQueue } from '@/components/shared/OfficeQueue'
import { OfficeDecisionPopup } from '@/components/shared/OfficeDecisionPopup'
import { OfficeDashboard } from '@/components/shared/OfficeDashboard'
import { Notice } from '@/components/shared/Notice'
import { NotificationBell } from '@/components/shared/NotificationBell'
import { NotificationPanel } from '@/components/shared/NotificationPanel'
import { PageHeader } from '@/components/shared/PageHeader'
import { Pager } from '@/components/shared/Pager'
import { PinField } from '@/components/shared/PinField'
import { Popup } from '@/components/shared/Popup'
import { Quantity } from '@/components/shared/Quantity'
import { QueueList } from '@/components/shared/QueueList'
import { QueuePage } from '@/components/shared/QueuePage'
import { Rail, RailCard, RailSection } from '@/components/shared/Rail'
import { ReportPage } from '@/components/shared/ReportPage'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { Segment } from '@/components/shared/Segment'
import { ShiftSteps } from '@/components/shared/ShiftSteps'
import { SideMenu } from '@/components/shared/SideMenu'
import { SidePanel } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { SyncStatus } from '@/components/shared/SyncStatus'
import { Tabs as SegmentedTabs } from '@/components/shared/Tabs'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkPage } from '@/components/shared/WorkPage'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import { YesCard } from '@/components/shared/YesCard'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  applyBrandColour,
  brandColours,
  type BrandColour,
} from '@/config/brand'
import i18n, { setAppLanguage, type AppLanguage } from '@/i18n'
import galleryEn from '@/i18n/en/gallery.json'
import galleryFr from '@/i18n/fr/gallery.json'
import { formatMoney } from '@/lib/money'

if (!i18n.hasResourceBundle('en', 'gallery')) {
  i18n.addResourceBundle('en', 'gallery', galleryEn, true, true)
}
if (!i18n.hasResourceBundle('fr', 'gallery')) {
  i18n.addResourceBundle('fr', 'gallery', galleryFr, true, true)
}

interface SampleBillRow {
  id: string
  index: number
  visit: string
  amount: number
  paid: boolean
  updated: boolean
}

interface SampleEntryRow {
  id: string
  index: number
  customName: string | null
  price: string
  saved: boolean
}

function makeSampleRows(): SampleBillRow[] {
  return Array.from({ length: 50 }, (_, idx) => ({
    id: `row-${idx + 1}`,
    index: idx + 1,
    visit: `V-${String(1800 + idx + 1).padStart(5, '0')}`,
    amount: (idx + 1) * 500,
    paid: idx % 2 === 0,
    updated: false,
  }))
}

function makeSampleEntryRows(): SampleEntryRow[] {
  return Array.from({ length: 100 }, (_, idx) => ({
    id: `entry-${idx + 1}`,
    index: idx + 1,
    customName: null,
    price: idx % 2 === 0 ? String((idx + 1) * 500) : '',
    saved: idx % 2 === 0,
  }))
}

/** Tracks redraws only inside the dev/test gallery, never in live DataTable. */
function RowRenderStamp({
  testId,
  children,
}: {
  testId: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.dataset.renderCount = String(Number(el.dataset.renderCount ?? '0') + 1)
  })

  return (
    <span ref={ref} data-testid={testId}>
      {children}
    </span>
  )
}

export function GalleryPage() {
  const { t, i18n: activeI18n } = useTranslation(['gallery', 'common'])
  const currentLang: AppLanguage = activeI18n.language.startsWith('fr')
    ? 'fr'
    : 'en'
  const [brandColour, setBrandColour] = useState<BrandColour>(() => {
    const attr =
      typeof document !== 'undefined'
        ? document.documentElement.getAttribute('data-brand')
        : null
    return applyBrandColour(attr)
  })

  const [galleryFeedback] = useState(createFeedbackStore)

  const [nameValue, setNameValue] = useState('')
  const [gBellOpen, setGBellOpen] = useState(false)
  const [gGroupCollapsed, setGGroupCollapsed] = useState(true)
  const [gQueueTab, setGQueueTab] = useState<'patients' | 'store'>('patients')
  const [gQueueId, setGQueueId] = useState('q1')
  const [gQueueQuery, setGQueueQuery] = useState('')
  const [gPopupOpen, setGPopupOpen] = useState(false)
  const [officeDecisionOpen, setOfficeDecisionOpen] = useState(false)
  const [gSegment, setGSegment] = useState<'find' | 'new' | 'walkin'>('find')
  const [gMethod, setGMethod] = useState<'cash' | 'mtn' | 'orange'>('cash')
  const [gSelectedRow, setGSelectedRow] = useState('r1')
  const [gPage, setGPage] = useState(1)
  const [phoneValue, setPhoneValue] = useState('')
  const [amountValue, setAmountValue] = useState('11250')
  const [notesValue, setNotesValue] = useState('')
  const [passwordValue, setPasswordValue] = useState('12345678')
  const [method, setMethod] = useState('cash')
  const [pinValue, setPinValue] = useState('')
  const [searchValue, setSearchValue] = useState('')
  const [layoutSearchValue, setLayoutSearchValue] = useState('')
  const [quantityValue, setQuantityValue] = useState(2)
  const [checked, setChecked] = useState(true)
  const [soundOn, setSoundOn] = useState(true)
  const [roomRule, setRoomRule] = useState('night')
  const [dialogOpen, setDialogOpen] = useState(false)

  const [tableRows, setTableRows] = useState<SampleBillRow[]>(makeSampleRows)
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(
    () => new Set(),
  )

  const [entryRows, setEntryRows] =
    useState<SampleEntryRow[]>(makeSampleEntryRows)

  const updateRow12 = () => {
    setTableRows((prev) =>
      prev.map((row) =>
        row.id === 'row-12'
          ? {
              ...row,
              amount: row.amount + 2500,
              paid: true,
              updated: true,
            }
          : row,
      ),
    )
    setHighlightedIds(new Set(['row-12']))
  }

  const columns = useMemo<readonly DataTableColumn<SampleBillRow>[]>(
    () => [
      {
        key: 'patient',
        header: t('gallery:table.colPatient'),
        render: (row) => (
          <RowRenderStamp testId={`data-row-stamp-${row.id}`}>
            {t('gallery:table.patientPrefix', { index: row.index })}
            {row.updated ? ` (${t('gallery:table.updatedTag')})` : ''}
          </RowRenderStamp>
        ),
      },
      {
        key: 'visit',
        header: t('gallery:table.colVisit'),
        render: (row) => row.visit,
      },
      {
        key: 'amount',
        header: t('gallery:table.colAmount'),
        align: 'right',
        render: (row) => (
          <Money amount={row.amount} currency="XAF" locale={currentLang} />
        ),
      },
      {
        key: 'status',
        header: t('gallery:table.colStatus'),
        render: (row) => (
          <Status
            tone={row.paid ? 'ok' : 'bad'}
            label={
              row.paid ? t('gallery:status.paid') : t('gallery:status.unpaid')
            }
          />
        ),
      },
    ],
    [t, currentLang],
  )

  const tableTotal = useMemo(
    () => tableRows.reduce((sum, r) => sum + r.amount, 0),
    [tableRows],
  )

  const getEntryName = useCallback(
    (row: SampleEntryRow) => {
      if (row.customName !== null) return row.customName
      if (row.index === 1) return t('gallery:entryTable.sampleRow1')
      if (row.index === 2) return t('gallery:entryTable.sampleRow2')
      return t('gallery:entryTable.sampleRowPrefix', { index: row.index })
    },
    [t],
  )

  const entryColumns = useMemo<readonly EntryTableColumn<SampleEntryRow>[]>(
    () => [
      {
        key: 'name',
        header: t('gallery:entryTable.colName'),
        getValue: getEntryName,
        onChange: (rowId, val) =>
          setEntryRows((prev) =>
            prev.map((r) => (r.id === rowId ? { ...r, customName: val } : r)),
          ),
      },
      {
        key: 'price',
        header: t('gallery:entryTable.colPrice'),
        align: 'right',
        inputMode: 'numeric',
        getValue: (row) => row.price,
        getError: (row) =>
          row.price && !/^\d+$/.test(row.price)
            ? t('gallery:entryTable.invalidPriceError')
            : undefined,
        onChange: (rowId, val) =>
          setEntryRows((prev) =>
            prev.map((r) =>
              r.id === rowId
                ? {
                    ...r,
                    price: val,
                    saved: /^\d+$/.test(val) && !!getEntryName(r),
                  }
                : r,
            ),
          ),
      },
    ],
    [t, getEntryName],
  )

  const getEntryRowState = useCallback(
    (row: SampleEntryRow): EntryTableRowState =>
      row.saved
        ? { status: 'saved', statusLabel: t('gallery:entryTable.saved') }
        : {
            status: 'pending',
            statusLabel: t('gallery:entryTable.pending'),
          },
    [t],
  )

  const renderEntryStamp = useCallback(
    (row: SampleEntryRow) => (
      <RowRenderStamp testId={`entry-row-stamp-${row.id}`}>{''}</RowRenderStamp>
    ),
    [],
  )

  const searchResults = useMemo<SearchBoxResult[]>(() => {
    const all: SearchBoxResult[] = [
      {
        id: 's-1',
        name: t('gallery:fields.searchSample1Name'),
        meta: t('gallery:fields.searchSample1Meta'),
        trailing: '1,500',
      },
      {
        id: 's-2',
        name: t('gallery:fields.searchSample2Name'),
        meta: t('gallery:fields.searchSample2Meta'),
        trailing: '5,000',
      },
      {
        id: 's-3',
        name: t('gallery:fields.searchSample3Name'),
        meta: t('gallery:fields.searchSample3Meta'),
        trailing: '2,200',
      },
    ]
    const q = searchValue.trim().toLowerCase()
    if (!q) return all
    return all.filter((item) => item.name.toLowerCase().includes(q))
  }, [searchValue, t])

  return (
    <TooltipProvider>
      <div className="relative min-h-screen bg-page p-6 text-ink">
        <div className="mx-auto flex w-full max-w-content flex-col gap-6">
          <header className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-line bg-surface p-6">
            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-bold text-ink">
                {t('gallery:title')}
              </h1>
              <p className="text-base text-ink-quiet">
                {t('gallery:subtitle')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <Choice<BrandColour>
                ariaLabel={t('gallery:controls.colourLabel')}
                value={brandColour}
                onChange={(colour) => {
                  setBrandColour(applyBrandColour(colour))
                }}
                options={brandColours.map((code) => ({
                  value: code,
                  label: t(`common:colours.${code}`),
                  brandColour: code,
                }))}
              />

              <Choice<AppLanguage>
                ariaLabel={t('gallery:controls.languageLabel')}
                value={currentLang}
                onChange={(lang) => {
                  void setAppLanguage(lang)
                }}
                options={[
                  { value: 'en', label: t('common:shell.english') },
                  { value: 'fr', label: t('common:shell.french') },
                ]}
              />
            </div>
          </header>

          {/* 1. Buttons */}
          <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.buttons')}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="main">
                {t('gallery:buttons.main')}
              </Button>
              <Button type="button" variant="main" shortcut="F4">
                {t('gallery:buttons.mainShortcut')}
              </Button>
              <Button type="button" variant="main" size="lg">
                {t('gallery:buttons.mainLarge')}
              </Button>
              <Button
                type="button"
                variant="main"
                loading
                loadingLabel={t('gallery:buttons.loading')}
              >
                {t('gallery:buttons.main')}
              </Button>
              <Button type="button" variant="other">
                {t('gallery:buttons.other')}
              </Button>
              <Button type="button" variant="danger">
                {t('gallery:buttons.danger')}
              </Button>
              <Button type="button" variant="main" disabled>
                {t('gallery:buttons.disabled')}
              </Button>
            </div>
          </section>

          {/* 2. Fields, Choice, PinField, SearchBox */}
          <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.fields')}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                label={t('gallery:fields.patientName')}
                help={t('gallery:fields.patientNameHelp')}
                value={nameValue}
                onChange={setNameValue}
              />
              <Field
                label={t('gallery:fields.phoneLabel')}
                help={t('gallery:fields.phoneHelp')}
                type="tel"
                value={phoneValue}
                onChange={setPhoneValue}
              />
              <Field
                label={t('gallery:fields.amountLabel')}
                help={t('gallery:fields.amountHelp')}
                type="number-formatted"
                locale={currentLang}
                value={amountValue}
                onChange={setAmountValue}
              />
              <Field
                label={t('gallery:fields.errorFieldLabel')}
                error={t('gallery:fields.errorFieldMessage')}
                value="0"
                onChange={() => {}}
              />
              <Field
                label={t('gallery:fields.passwordLabel')}
                help={t('gallery:fields.passwordHelp')}
                type="password"
                value={passwordValue}
                onChange={setPasswordValue}
                showPasswordLabel={t('common:actions.showPassword')}
                hidePasswordLabel={t('common:actions.hidePassword')}
              />
              <Field
                label={t('gallery:fields.notesLabel')}
                help={t('gallery:fields.notesHelp')}
                type="textarea"
                value={notesValue}
                onChange={setNotesValue}
              />
            </div>

            <Separator />

            <div className="flex flex-wrap items-start justify-between gap-6">
              <Choice
                ariaLabel={t('gallery:fields.choiceLabel')}
                value={method}
                onChange={setMethod}
                options={[
                  { value: 'cash', label: t('gallery:fields.choiceCash') },
                  { value: 'mtn', label: t('gallery:fields.choiceMtn') },
                  { value: 'orange', label: t('gallery:fields.choiceOrange') },
                ]}
              />

              <PinField
                label={t('gallery:fields.pinLabel')}
                value={pinValue}
                onChange={setPinValue}
                error={t('gallery:fields.pinError')}
              />
            </div>

            <SearchBox
              label={t('gallery:fields.searchLabel')}
              placeholder={t('gallery:fields.searchPlaceholder')}
              value={searchValue}
              onChange={setSearchValue}
              results={searchResults}
              emptyText={t('gallery:fields.searchEmpty')}
              autoFocus={false}
              onSelect={() => {}}
            />
          </section>

          {/* 3. Select, Checkbox, Switch, RadioGroup, Tabs, Progress, Quantity */}
          <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.controls')}
            </h2>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label>{t('gallery:controls.selectLabel')}</Label>
                <Select defaultValue="ward">
                  <SelectTrigger>
                    <SelectValue
                      placeholder={t('gallery:controls.selectPlaceholder')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ward">
                      {t('gallery:controls.selectOption1')}
                    </SelectItem>
                    <SelectItem value="private">
                      {t('gallery:controls.selectOption2')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <Label>{t('gallery:controls.progressLabel')}</Label>
                <Progress value={68} />
              </div>

              <div className="flex items-center gap-3">
                <Checkbox
                  id="gallery-emergency"
                  checked={checked}
                  onCheckedChange={(v) => setChecked(v === true)}
                />
                <Label htmlFor="gallery-emergency">
                  {t('gallery:controls.checkboxLabel')}
                </Label>
              </div>

              <div className="flex items-center gap-3">
                <Switch
                  id="gallery-sound"
                  checked={soundOn}
                  onCheckedChange={setSoundOn}
                />
                <Label htmlFor="gallery-sound">
                  {t('gallery:controls.switchLabel')}
                </Label>
              </div>

              <RadioGroup value={roomRule} onValueChange={setRoomRule}>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="night" id="rule-night" />
                  <Label htmlFor="rule-night">
                    {t('gallery:controls.radioOption1')}
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="day" id="rule-day" />
                  <Label htmlFor="rule-day">
                    {t('gallery:controls.radioOption2')}
                  </Label>
                </div>
              </RadioGroup>

              <div className="flex flex-wrap items-center gap-6">
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-semibold text-ink-quiet">
                    {t('gallery:controls.quantityLabel')}
                  </span>
                  <Quantity
                    value={quantityValue}
                    onChange={setQuantityValue}
                    decreaseLabel={t('common:actions.decreaseQuantity')}
                    increaseLabel={t('common:actions.increaseQuantity')}
                    inputLabel={t('common:actions.quantity')}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-semibold text-ink-quiet">
                    {t('gallery:controls.quantityStaticLabel')}
                  </span>
                  <Quantity
                    value={3}
                    editable={false}
                    decreaseLabel={t('common:actions.decreaseQuantity')}
                    increaseLabel={t('common:actions.increaseQuantity')}
                    inputLabel={t('common:actions.quantity')}
                  />
                </div>
              </div>
            </div>

            <Tabs defaultValue="services">
              <TabsList aria-label={t('gallery:controls.tabsLabel')}>
                <TabsTrigger value="services">
                  {t('gallery:controls.tabOne')}
                </TabsTrigger>
                <TabsTrigger value="drugs">
                  {t('gallery:controls.tabTwo')}
                </TabsTrigger>
                <TabsTrigger value="stock">
                  {t('gallery:controls.tabThree')}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="services">
                <p className="text-base text-ink-quiet">
                  {t('gallery:controls.tabOne')}
                </p>
              </TabsContent>
              <TabsContent value="drugs">
                <p className="text-base text-ink-quiet">
                  {t('gallery:controls.tabTwo')}
                </p>
              </TabsContent>
              <TabsContent value="stock">
                <p className="text-base text-ink-quiet">
                  {t('gallery:controls.tabThree')}
                </p>
              </TabsContent>
            </Tabs>
          </section>

          {/* 4. Money */}
          <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">{t('gallery:sections.money')}</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="flex flex-col gap-1">
                <span className="text-sm text-ink-quiet">
                  {t('gallery:money.zeroDecimalsLabel')}
                </span>
                <Money
                  amount={11250}
                  currency="XAF"
                  locale={currentLang}
                  showCurrency
                  size="balance"
                />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-sm text-ink-quiet">
                  {t('gallery:money.twoDecimalsLabel')}
                </span>
                <Money
                  amount={125050}
                  currency="USD"
                  locale={currentLang}
                  showCurrency
                  size="total"
                />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-sm text-ink-quiet">
                  {t('gallery:money.refundLabel')}
                </span>
                <Money
                  amount={-2000}
                  currency="XAF"
                  locale={currentLang}
                  showCurrency
                  size="total"
                />
              </div>
            </div>
            <p className="text-sm text-ink-quiet">
              {t('gallery:money.tableRuleNote')}
            </p>
          </section>

          {/* 5. Status, SyncStatus, Notice */}
          <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.statusAndNotices')}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <Status tone="ok" label={t('gallery:status.paid')} />
              <Status tone="warn" label={t('gallery:status.partPaid')} />
              <Status tone="bad" label={t('gallery:status.unpaid')} />
              <Status tone="info" label={t('gallery:status.admitted')} />
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <SyncStatus
                state="online"
                label={t('common:shell.statusOnline')}
                detail={t('common:shell.statusOnlineDetail', { time: '10:42' })}
              />
              <SyncStatus
                state="sending"
                label={t('common:shell.statusSending', { count: 3 })}
              />
              <SyncStatus
                state="offline"
                label={t('common:shell.statusOffline')}
                detail={t('common:shell.statusOfflineDetail')}
                trailing={t('common:shell.statusOfflineWaiting', { count: 3 })}
              />
              <SyncStatus
                state="problem"
                label={t('common:shell.statusProblem', { count: 1 })}
              />
            </div>

            <Notice
              tone="ok"
              title={t('gallery:status.noticeOkTitle')}
              body={t('gallery:status.noticeOkBody')}
            />
            <Notice
              tone="warn"
              title={t('gallery:status.noticeWarnTitle')}
              body={t('gallery:status.noticeWarnBody')}
            />
            <Notice
              tone="bad"
              title={t('gallery:status.noticeBadTitle')}
              body={t('gallery:status.noticeBadBody')}
            />
          </section>

          {/* 6. 50-row DataTable stillness check */}
          <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold">
                {t('gallery:sections.table50')}
              </h2>
              <Button
                type="button"
                variant="other"
                onClick={updateRow12}
                data-testid="update-row-12"
              >
                {t('gallery:table.updateRowButton')}
              </Button>
            </div>
            <div data-testid="stillness-table">
              <DataTable
                columns={columns}
                rows={tableRows}
                highlightedIds={highlightedIds}
                showMoreLabel={t('common:actions.showMore')}
                totals={{
                  patient: t('gallery:table.totalLabel'),
                  amount: (
                    <Money
                      amount={tableTotal}
                      currency="XAF"
                      locale={currentLang}
                    />
                  ),
                }}
              />
            </div>
          </section>

          {/* 7. 100-row EntryTable */}
          <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.entryTable')}
            </h2>
            <div className="flex max-h-96 flex-col overflow-y-auto">
              <EntryTable
                columns={entryColumns}
                rows={entryRows}
                statusHeader={t('gallery:entryTable.colStatus')}
                getRowState={getEntryRowState}
                renderStatusExtra={renderEntryStamp}
              />
            </div>
          </section>

          {/* 8. Dialogs, Popover, Tooltip, Dropdown, Toast, ScanResult */}
          <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.overlays')}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogTrigger asChild>
                  <Button type="button" variant="other">
                    {t('gallery:overlays.openDialog')}
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>
                      {t('gallery:overlays.dialogTitle')}
                    </DialogTitle>
                    <DialogDescription>
                      {t('gallery:overlays.dialogDesc')}
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="other"
                      onClick={() => setDialogOpen(false)}
                    >
                      {t('common:actions.cancel')}
                    </Button>
                    <Button
                      type="button"
                      variant="main"
                      onClick={() => setDialogOpen(false)}
                    >
                      {t('common:actions.save')}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button type="button" variant="other">
                    {t('gallery:overlays.openAlert')}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {t('gallery:overlays.alertTitle')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      {t('gallery:overlays.alertDesc')}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>
                      {t('common:actions.cancel')}
                    </AlertDialogCancel>
                    <AlertDialogAction>
                      {t('gallery:overlays.confirmDanger')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button type="button" variant="other">
                    {t('gallery:overlays.tooltipTrigger')}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {t('gallery:overlays.tooltipBody')}
                </TooltipContent>
              </Tooltip>

              <Popover>
                <PopoverTrigger asChild>
                  <Button type="button" variant="other">
                    {t('gallery:overlays.popoverTrigger')}
                  </Button>
                </PopoverTrigger>
                <PopoverContent>
                  <p>{t('gallery:overlays.popoverBody')}</p>
                </PopoverContent>
              </Popover>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="other">
                    {t('gallery:overlays.menuTrigger')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem>
                    {t('gallery:overlays.menuItemOne')}
                  </DropdownMenuItem>
                  <DropdownMenuItem>
                    {t('gallery:overlays.menuItemTwo')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                type="button"
                variant="other"
                onClick={() =>
                  galleryFeedback.showToast({
                    message: t('gallery:overlays.toastMessage'),
                    undoLabel: t('common:actions.undo'),
                    onUndo: () => galleryFeedback.clear(),
                  })
                }
              >
                {t('gallery:overlays.showToast')}
              </Button>

              <Button
                type="button"
                variant="other"
                onClick={() =>
                  galleryFeedback.showScan({
                    kind: 'ok',
                    title: t('gallery:overlays.scanOkTitle'),
                  })
                }
              >
                {t('gallery:overlays.showScanOk')}
              </Button>
              <Button
                type="button"
                variant="other"
                onClick={() =>
                  galleryFeedback.showScan({
                    kind: 'warn',
                    title: t('gallery:overlays.scanWarnTitle'),
                  })
                }
              >
                {t('gallery:overlays.showScanWarn')}
              </Button>
              <Button
                type="button"
                variant="other"
                onClick={() =>
                  galleryFeedback.showScan({
                    kind: 'bad',
                    title: t('gallery:overlays.scanBadTitle'),
                    subtitle: t('gallery:overlays.scanBadSub'),
                  })
                }
              >
                {t('gallery:overlays.showScanBad')}
              </Button>
            </div>
          </section>

          {/* 9. Empty, Loading, Error & HospitalMark */}
          <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.states')}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <EmptyState
                title={t('gallery:states.emptyTitle')}
                body={t('gallery:states.emptyBody')}
                action={
                  <Button type="button" variant="main">
                    {t('gallery:states.emptyAction')}
                  </Button>
                }
              />
              <ErrorState
                title={t('gallery:states.errorTitle')}
                body={t('gallery:states.errorBody')}
                action={
                  <Button type="button" variant="other">
                    {t('common:actions.tryAgain')}
                  </Button>
                }
              />
            </div>

            <LoadingRows rows={4} columns={4} />

            <div className="flex flex-wrap items-center gap-8">
              <HospitalMark
                shortName={t('gallery:states.hospitalNoLogo')}
                variant="menu"
              />
              <HospitalMark
                shortName={t('gallery:states.hospitalWithLogo')}
                logoUrl="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='10' fill='teal'/%3E%3Cpath d='M26 14h12v12h12v12H38v12H26V38H14V26h12z' fill='white'/%3E%3C/svg%3E"
                variant="menu"
              />
            </div>
          </section>

          {/* 10. WorkPage, ListPage, ReportPage previews with scrollable table area */}
          <section className="flex flex-col gap-6 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:sections.layouts')}
            </h2>

            <div className="flex h-144 flex-col overflow-hidden rounded-md border border-line p-4">
              <WorkPage
                title={t('gallery:layouts.workTitle')}
                subtitle={t('gallery:layouts.workSubtitle')}
                controls={
                  <SearchBox
                    label={t('gallery:fields.searchLabel')}
                    placeholder={t('gallery:fields.searchPlaceholder')}
                    value={layoutSearchValue}
                    onChange={setLayoutSearchValue}
                    results={searchResults}
                    emptyText={t('gallery:fields.searchEmpty')}
                    autoFocus={false}
                    onSelect={() => {}}
                  />
                }
                panel={
                  <SidePanel
                    title={t('gallery:layouts.panelTitle')}
                    status={{
                      tone: 'warn',
                      label: t('gallery:status.partPaid'),
                    }}
                    facts={[
                      {
                        label: t('gallery:layouts.factTotal'),
                        value: (
                          <Money
                            amount={15000}
                            currency="XAF"
                            locale={currentLang}
                          />
                        ),
                      },
                      {
                        label: t('gallery:layouts.factPaid'),
                        value: (
                          <Money
                            amount={7750}
                            currency="XAF"
                            locale={currentLang}
                          />
                        ),
                      },
                    ]}
                    amountLabel={t('gallery:layouts.balanceLabel')}
                    amountValue={
                      <Money
                        amount={7250}
                        currency="XAF"
                        locale={currentLang}
                        showCurrency
                        size="balance"
                      />
                    }
                    olderDebt={t('gallery:layouts.olderDebt', {
                      amount: formatMoney(4000, 'XAF', currentLang, true),
                    })}
                    actions={
                      <>
                        <Button
                          type="button"
                          variant="main"
                          size="lg"
                          shortcut="F4"
                        >
                          {t('gallery:buttons.mainShortcut')}
                        </Button>
                        <Button type="button" variant="other">
                          {t('gallery:buttons.other')}
                        </Button>
                      </>
                    }
                  />
                }
              >
                <DataTable
                  columns={columns}
                  rows={tableRows.slice(0, 20)}
                  showMoreLabel={t('common:actions.showMore')}
                />
              </WorkPage>
            </div>

            <Separator />

            <div className="flex h-96 flex-col overflow-hidden rounded-md border border-line p-4">
              <ListPage
                title={t('gallery:layouts.listTitle')}
                action={
                  <Button type="button" variant="main" shortcut="F2">
                    {t('gallery:layouts.listAction')}
                  </Button>
                }
                controls={
                  <SearchBox
                    label={t('gallery:fields.searchLabel')}
                    placeholder={t('gallery:fields.searchPlaceholder')}
                    value={layoutSearchValue}
                    onChange={setLayoutSearchValue}
                    results={searchResults}
                    emptyText={t('gallery:fields.searchEmpty')}
                    autoFocus={false}
                    onSelect={() => {}}
                  />
                }
              >
                <DataTable
                  columns={columns}
                  rows={tableRows.slice(0, 20)}
                  showMoreLabel={t('common:actions.showMore')}
                />
              </ListPage>
            </div>

            <Separator />

            <ReportPage
              title={t('gallery:layouts.reportTitle')}
              action={
                <Button type="button" variant="other">
                  {t('gallery:layouts.reportAction')}
                </Button>
              }
              figures={[
                {
                  label: t('gallery:layouts.figureBilled'),
                  value: (
                    <Money
                      amount={185000}
                      currency="XAF"
                      locale={currentLang}
                      showCurrency
                    />
                  ),
                },
                {
                  label: t('gallery:layouts.figureReceived'),
                  value: (
                    <Money
                      amount={160000}
                      currency="XAF"
                      locale={currentLang}
                      showCurrency
                    />
                  ),
                },
                {
                  label: t('gallery:layouts.figureRefunds'),
                  value: (
                    <Money
                      amount={-5000}
                      currency="XAF"
                      locale={currentLang}
                      showCurrency
                    />
                  ),
                },
                {
                  label: t('gallery:layouts.figureNet'),
                  value: (
                    <Money
                      amount={155000}
                      currency="XAF"
                      locale={currentLang}
                      showCurrency
                    />
                  ),
                },
              ]}
            >
              <EmptyState
                title={t('gallery:states.emptyTitle')}
                body={t('gallery:states.emptyBody')}
              />
            </ReportPage>
          </section>

          {/* 11. New layout (1.16) shared components */}
          <section className="flex flex-col gap-6 rounded-md border border-line bg-surface p-6">
            <h2 className="text-lg font-bold">
              {t('gallery:v116.sectionTitle')}
            </h2>

            <PageHeader
              title={t('gallery:v116.headerTitle')}
              detail={t('gallery:v116.headerDetail')}
              testDataLabel={t('gallery:v116.testData')}
              offlineLabel={t('gallery:v116.offline')}
              actions={
                <Button type="button" variant="main" shortcut="F2">
                  {t('gallery:v116.newList')}
                </Button>
              }
              bell={
                <NotificationBell
                  unreadCount={3}
                  open={gBellOpen}
                  onClick={() => setGBellOpen((v) => !v)}
                  ariaLabel={t('gallery:v116.openBell')}
                />
              }
            />

            <div className="flex min-h-96 overflow-hidden rounded-md border border-line">
              <SideMenu
                brand={
                  <HospitalMark
                    variant="side"
                    shortName={t('gallery:states.hospitalWithLogo')}
                  />
                }
                ariaLabel={t('gallery:v116.navAria')}
                entries={[
                  {
                    kind: 'item',
                    item: {
                      id: 'home',
                      label: t('gallery:v116.navHome'),
                      icon: <Home />,
                      active: true,
                      onSelect: () => {},
                    },
                  },
                  {
                    kind: 'item',
                    item: {
                      id: 'live',
                      label: t('gallery:v116.navLive'),
                      icon: <Activity />,
                      onSelect: () => {},
                    },
                  },
                  {
                    kind: 'group',
                    group: {
                      id: 'cash',
                      label: t('gallery:v116.navCash'),
                      collapsed: gGroupCollapsed,
                      onToggle: () => setGGroupCollapsed((v) => !v),
                      items: [
                        {
                          id: 'receive',
                          label: t('gallery:v116.navReceive'),
                          icon: <Wallet />,
                          badge: 2,
                          onSelect: () => {},
                        },
                        {
                          id: 'money',
                          label: t('gallery:v116.navReports'),
                          icon: <Wallet />,
                          onSelect: () => {},
                        },
                      ],
                    },
                  },
                  {
                    kind: 'group',
                    group: {
                      id: 'admin',
                      label: t('gallery:v116.navAdmin'),
                      collapsed: false,
                      onToggle: () => {},
                      items: [
                        {
                          id: 'prices',
                          label: t('gallery:v116.navPrices'),
                          icon: <Tag />,
                          badge: 1,
                          onSelect: () => {},
                        },
                      ],
                    },
                  },
                ]}
                connectionLabel={t('gallery:v116.connOk')}
                connectionOk
                onConnectionClick={() => {}}
                personInitials="CM"
                personName={t('gallery:v116.personName')}
                personDetail={t('gallery:v116.personDetail')}
                onPersonClick={() => {}}
                signOutLabel={t('gallery:v116.signOut')}
                onSignOut={() => {}}
              />

              <QueuePage
                hasSelection={Boolean(gQueueId)}
                backLabel={t('gallery:v116.backToList')}
                onBack={() => setGQueueId('')}
                queue={
                  <QueueList
                    tabs={
                      <SegmentedTabs
                        ariaLabel={t('gallery:v116.navAria')}
                        value={gQueueTab}
                        onChange={setGQueueTab}
                        options={[
                          {
                            value: 'patients',
                            label: t('gallery:v116.tabPatients'),
                          },
                          {
                            value: 'store',
                            label: t('gallery:v116.tabStore'),
                            badge: 2,
                          },
                        ]}
                      />
                    }
                    search={
                      <SearchBox
                        label={t('gallery:v116.queueSearch')}
                        placeholder={t('gallery:v116.queueSearch')}
                        value={gQueueQuery}
                        onChange={setGQueueQuery}
                        results={[]}
                        emptyText=""
                        autoFocus={false}
                        onSelect={() => {}}
                      />
                    }
                    selectedId={gQueueId}
                    onSelect={setGQueueId}
                    groups={[
                      {
                        id: 'ready',
                        label: t('gallery:v116.groupReady'),
                        count: 2,
                        items: [
                          {
                            id: 'q1',
                            name: 'Paul Mbarga',
                            time: '05:58',
                            subtitle: 'P-0090',
                            statusLabel: t('gallery:v116.statusEmergency'),
                            statusTone: 'bad',
                          },
                          {
                            id: 'q2',
                            name: 'Peter Che',
                            time: '08:18',
                            subtitle: 'C1-00199',
                            statusLabel: t('gallery:v116.statusPaid'),
                            statusTone: 'ok',
                          },
                        ],
                      },
                      {
                        id: 'unpaid',
                        label: t('gallery:v116.groupUnpaid'),
                        count: 1,
                        items: [
                          {
                            id: 'q3',
                            name: 'Esther Mpondo',
                            time: '06:30',
                            subtitle: 'P-0097',
                            statusLabel: t('gallery:v116.statusUnpaid'),
                            statusTone: 'warn',
                          },
                        ],
                      },
                    ]}
                  />
                }
              >
                <EmptyState
                  title={t('gallery:states.emptyTitle')}
                  body={t('gallery:states.emptyBody')}
                />
                <ActionBar
                  help={t('gallery:v116.queueHelp')}
                  actions={
                    <Button
                      type="button"
                      variant="main"
                      size="lg"
                      shortcut="Enter"
                    >
                      {t('gallery:v116.giveOut')}
                    </Button>
                  }
                />
              </QueuePage>
            </div>

            <OfficeLinks
              title={t('gallery:v116.cashToReceive')}
              items={[
                {
                  id: 'example',
                  label: t('gallery:v116.giveOut'),
                  value: '3',
                  onOpen: () => undefined,
                },
              ]}
            />
            <Choice
              appearance="radio"
              ariaLabel={t('gallery:v116.today')}
              value="one"
              onChange={() => undefined}
              options={[
                { value: 'one', label: t('gallery:v116.today') },
                { value: 'two', label: t('gallery:v116.last7Days') },
              ]}
            />
            <OfficeSection card title={t('gallery:v116.cashToReceive')}>
              <OfficeFigures
                items={[
                  {
                    id: 'cash',
                    label: t('gallery:v116.cashToReceive'),
                    value: '185,000 XAF',
                    accent: true,
                  },
                ]}
              />
              <OfficeNote>{t('gallery:v116.queueHelp')}</OfficeNote>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <ComputerCard
                  name={t('gallery:v116.cashToReceive')}
                  department={t('gallery:v116.queueHelp')}
                  status={
                    <Status tone="ok" label={t('gallery:v116.queueHelp')} />
                  }
                  staff={t('gallery:v116.giveOut')}
                  time="14:42"
                  activity={t('gallery:v116.cashToReceive')}
                  openLabel={t('gallery:v116.giveOut')}
                  onOpen={() => undefined}
                />
                <ValueBars
                  rows={[
                    {
                      id: 'one',
                      label: t('gallery:v116.cashToReceive'),
                      value: 185000,
                      formatted: '185,000 XAF',
                    },
                  ]}
                />
              </div>
              <DataTable
                office
                rows={[{ id: 'one', label: t('gallery:v116.cashToReceive') }]}
                columns={[
                  {
                    key: 'label',
                    header: t('gallery:v116.cashToReceive'),
                    render: (row) => row.label,
                  },
                ]}
                footer={t('gallery:v116.queueHelp')}
              />
              <EntryTable
                office
                rows={[
                  {
                    id: 'office-entry',
                    label: t('gallery:v116.cashToReceive'),
                  },
                ]}
                columns={[
                  {
                    key: 'label',
                    header: t('gallery:v116.cashToReceive'),
                    getValue: (row) => row.label,
                    kind: 'display-link',
                  },
                ]}
                getRowState={() => ({ status: 'saved' })}
                statusHeader={t('gallery:v116.queueHelp')}
              />
              <Segment
                appearance="underline"
                value="one"
                ariaLabel={t('gallery:v116.cashToReceive')}
                options={[
                  { value: 'one', label: t('gallery:v116.cashToReceive') },
                  { value: 'two', label: t('gallery:v116.giveOut') },
                ]}
                onChange={() => undefined}
              />
            </OfficeSection>

            <OfficeExecutive
              title={t('gallery:v116.waitingForYou')}
              description={t('gallery:v116.today')}
              action={
                <Button onClick={() => setOfficeDecisionOpen(true)}>
                  {t('gallery:v116.yesPriceTitle')}
                </Button>
              }
              financial={
                <OfficeSection card>
                  <MoneyBar
                    variant="executive"
                    title={t('gallery:v116.receivedToday')}
                    totalText="659,000"
                    currency="XAF"
                    comparisonText={t('gallery:v116.moreThanYesterday')}
                    parts={[
                      {
                        kind: 'cash',
                        label: t('gallery:v116.cash'),
                        amount: 659000,
                        formattedAmount: '659,000',
                      },
                    ]}
                  />
                </OfficeSection>
              }
              chart={
                <DayColumns
                  variant="dashboard"
                  shortPlot
                  title={t('gallery:v116.last7Days')}
                  days={[
                    {
                      key: 'today',
                      dayLabel: t('gallery:v116.today'),
                      amount: 659000,
                      formattedAmount: '659k',
                      isToday: true,
                    },
                  ]}
                />
              }
              decisions={
                <OfficeSection card title={t('gallery:v116.waitingForYou')}>
                  <OfficeQueue
                    empty={t('gallery:states.emptyTitle')}
                    rows={[
                      {
                        id: 'review',
                        label: t('gallery:v116.yesPriceTitle'),
                        detail: t('gallery:v116.yesPriceMeta'),
                        action: t('gallery:v116.yesBtn'),
                        onOpen: () => setOfficeDecisionOpen(true),
                      },
                    ]}
                  />
                </OfficeSection>
              }
              people={
                <OfficeSection card title={t('gallery:v116.navLive')}>
                  <OfficeQueue
                    rows={[]}
                    empty={t('gallery:states.emptyTitle')}
                  />
                </OfficeSection>
              }
              attention={
                <OfficeLinks
                  horizontal
                  title={t('gallery:v116.cashToReceive')}
                  items={[
                    {
                      id: 'one',
                      label: t('gallery:v116.cashToReceive'),
                      value: '2',
                      onOpen: () => {},
                    },
                  ]}
                />
              }
            />
            {officeDecisionOpen ? (
              <OfficeDecisionPopup
                title={t('gallery:v116.yesPriceTitle')}
                subtitle={t('gallery:v116.yesPriceMeta')}
                name={t('gallery:v116.waitingForYou')}
                fields={[
                  {
                    label: t('gallery:v116.today'),
                    value: t('gallery:v116.cashToReceiveSub'),
                  },
                ]}
                notice={t('gallery:v116.cashToReceiveSub')}
                positive={t('gallery:v116.yesBtn')}
                negative={t('gallery:v116.noBtn')}
                cancel={t('common:actions.cancel')}
                closeLabel={t('common:actions.closeDialog')}
                busy={false}
                onClose={() => setOfficeDecisionOpen(false)}
                onPositive={() => setOfficeDecisionOpen(false)}
                onNegative={() => setOfficeDecisionOpen(false)}
              />
            ) : null}

            <OfficeDashboard
              priority={{
                id: 'cash',
                label: t('gallery:v116.cashToReceive'),
                value: '185,000',
                detail: t('gallery:v116.cashToReceiveSub'),
                action: t('gallery:v116.cashToReceive'),
                canOpen: true,
                onOpen: () => {},
              }}
              metrics={[
                {
                  id: 'received',
                  label: t('gallery:v116.receivedToday'),
                  value: '667,000',
                  detail: t('gallery:v116.moreThanYesterday'),
                  onOpen: () => {},
                },
              ]}
              collections={
                <DayColumns
                  title={t('gallery:v116.last7Days')}
                  variant="dashboard"
                  days={[
                    {
                      key: 'today',
                      dayLabel: t('gallery:v116.today'),
                      amount: 667000,
                      formattedAmount: '667k',
                      isToday: true,
                    },
                  ]}
                />
              }
              methods={
                <MoneyBar
                  title={t('gallery:v116.receivedToday')}
                  variant="dashboard"
                  totalText="667,000"
                  currency="XAF"
                  parts={[
                    {
                      kind: 'cash',
                      label: t('gallery:v116.cash'),
                      amount: 454000,
                      formattedAmount: '454,000',
                    },
                  ]}
                />
              }
              attentionTitle={t('gallery:v116.waitingForYou')}
              attention={[
                {
                  id: 'prices',
                  label: t('gallery:v116.yesPriceTitle'),
                  detail: t('gallery:v116.yesPriceMeta'),
                  badge: '1',
                  onOpen: () => {},
                },
              ]}
              activityTitle={t('gallery:v116.navLive')}
              activity={[]}
              activityAction={t('gallery:v116.navLive')}
              activityNote={t('gallery:v116.cashToReceiveSub')}
              onOpenActivity={() => {}}
              emptyAttention={t('gallery:v116.waitingForYou')}
              emptyActivity={t('gallery:v116.navLive')}
            />
            <div className="overflow-hidden rounded-md border border-line">
              <HomePage
                rail={
                  <Rail>
                    <RailSection title={t('gallery:v116.waitingForYou')}>
                      <RailCard
                        icon={<Wallet />}
                        title={t('gallery:v116.cashToReceive')}
                        subtitle={t('gallery:v116.cashToReceiveSub')}
                        badge={2}
                        onClick={() => {}}
                      />
                      <RailCard
                        icon={<Package />}
                        title={t('gallery:v116.stockChecks')}
                        badge={3}
                        onClick={() => {}}
                      />
                    </RailSection>
                  </Rail>
                }
              >
                <ShiftSteps
                  steps={[
                    { label: t('gallery:v116.shiftClosed'), state: 'done' },
                    { label: t('gallery:v116.reportSent'), state: 'done' },
                    { label: t('gallery:v116.cashWaiting'), state: 'current' },
                  ]}
                />

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <MoneyBar
                    title={t('gallery:v116.receivedToday')}
                    totalText="155,600"
                    currency="XAF"
                    comparisonText={t('gallery:v116.moreThanYesterday')}
                    parts={[
                      {
                        kind: 'cash',
                        label: t('gallery:v116.cash'),
                        amount: 101200,
                        formattedAmount: '101,200',
                      },
                      {
                        kind: 'mtn',
                        label: t('gallery:v116.mtn'),
                        amount: 38000,
                        formattedAmount: '38,000',
                      },
                      {
                        kind: 'orange',
                        label: t('gallery:v116.orange'),
                        amount: 16400,
                        formattedAmount: '16,400',
                      },
                    ]}
                  />
                  <DayColumns
                    title={t('gallery:v116.last7Days')}
                    days={[
                      {
                        key: 'd1',
                        dayLabel: 'Sun',
                        amount: 80,
                        formattedAmount: '80,000',
                      },
                      {
                        key: 'd2',
                        dayLabel: 'Mon',
                        amount: 65,
                        formattedAmount: '65,000',
                      },
                      {
                        key: 'd3',
                        dayLabel: 'Tue',
                        amount: 110,
                        formattedAmount: '110,000',
                      },
                      {
                        key: 'd4',
                        dayLabel: 'Wed',
                        amount: 75,
                        formattedAmount: '75,000',
                      },
                      {
                        key: 'd5',
                        dayLabel: 'Thu',
                        amount: 130,
                        formattedAmount: '130,000',
                      },
                      {
                        key: 'd6',
                        dayLabel: 'Fri',
                        amount: 120,
                        formattedAmount: '120,000',
                      },
                      {
                        key: 'd7',
                        dayLabel: 'Today',
                        amount: 155,
                        formattedAmount: '155,600',
                        isToday: true,
                      },
                    ]}
                  />
                </div>

                <div>
                  <YesCard
                    icon={<Tag />}
                    title={t('gallery:v116.yesPriceTitle')}
                    meta={t('gallery:v116.yesPriceMeta')}
                    priceChanges={[
                      {
                        id: 'p1',
                        name: 'Paracetamol 500 mg',
                        oldPrice: '50',
                        newPrice: '75',
                      },
                    ]}
                    yesLabel={t('gallery:v116.yesBtn')}
                    noLabel={t('gallery:v116.noBtn')}
                    onYes={() => {}}
                    onNo={() => {}}
                  />
                  <YesCard
                    icon={<UserPlus />}
                    iconTone="warn"
                    title={t('gallery:v116.yesStaffTitle')}
                    meta={t('gallery:v116.yesStaffMeta')}
                    yesLabel={t('gallery:v116.keepBtn')}
                    noLabel={t('gallery:v116.undoBtn')}
                    large
                    onYes={() => {}}
                    onNo={() => {}}
                  />
                </div>
              </HomePage>
            </div>
          </section>

          <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-ink">
                {t('gallery:workspace.title')}
              </h2>
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={() => setGPopupOpen(true)}
              >
                {t('gallery:workspace.openPopup')}
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Status tone="ok" label={t('gallery:workspace.toneOk')} />
              <Status tone="warn" label={t('gallery:workspace.toneWarn')} />
              <Status tone="debt" label={t('gallery:workspace.toneDebt')} />
              <Status tone="unpaid" label={t('gallery:workspace.toneUnpaid')} />
              <Status tone="bad" label={t('gallery:workspace.toneBad')} />
              <Status tone="info" label={t('gallery:workspace.toneInfo')} />
              <Status
                tone="disabled"
                label={t('gallery:workspace.toneDisabled')}
              />
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <ToneArea tone="main" label={t('gallery:workspace.amountDue')}>
                <div className="text-amount font-bold text-ink tabular-nums">
                  <Money amount={6250} currency="XAF" locale={currentLang} />
                </div>
              </ToneArea>
              <ToneArea tone="ok" label={t('gallery:workspace.changeToGive')}>
                <div className="text-cash font-bold text-ok-area-ink tabular-nums">
                  <Money amount={3750} currency="XAF" locale={currentLang} />
                </div>
              </ToneArea>
              <ToneArea tone="warn" label={t('gallery:workspace.shortTitle')}>
                <div className="text-table font-semibold text-warn-ink">
                  {t('gallery:workspace.shortBody')}
                </div>
              </ToneArea>
            </div>

            <Workspace className="rounded-card border border-line">
              <WorkspacePanel
                dividerRight
                className="w-ws-queue shrink-0"
                head={
                  <div className="flex flex-col gap-2">
                    <div className="text-lg font-bold text-ink">
                      {t('gallery:workspace.queueTitle')}
                    </div>
                    <Segment<'find' | 'new' | 'walkin'>
                      ariaLabel={t('gallery:workspace.segmentLabel')}
                      value={gSegment}
                      onChange={setGSegment}
                      options={[
                        {
                          value: 'find',
                          label: t('gallery:workspace.segFind'),
                        },
                        { value: 'new', label: t('gallery:workspace.segNew') },
                        {
                          value: 'walkin',
                          label: t('gallery:workspace.segWalkIn'),
                        },
                      ]}
                    />
                  </div>
                }
                foot={
                  <Pager
                    summary={t('gallery:workspace.pagerSummary', {
                      page: gPage,
                    })}
                    hasPrev={gPage > 1}
                    hasNext={gPage < 3}
                    onPrev={() => setGPage((p) => Math.max(1, p - 1))}
                    onNext={() => setGPage((p) => Math.min(3, p + 1))}
                    prevLabel={t('gallery:workspace.prev')}
                    nextLabel={t('gallery:workspace.next')}
                  />
                }
              >
                <RowList ariaLabel={t('gallery:workspace.queueTitle')}>
                  {['r1', 'r2', 'r3'].map((id, idx) => (
                    <RowListItem
                      key={id}
                      tall
                      selected={gSelectedRow === id}
                      onClick={() => setGSelectedRow(id)}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-item font-semibold text-ink">
                          {t('gallery:table.patientPrefix', { index: idx + 1 })}
                        </div>
                        <div className="text-label text-ink-quiet">
                          V-0187{idx}
                        </div>
                      </div>
                      <span className="shrink-0 text-item font-semibold text-debt-ink tabular-nums">
                        {(idx + 1) * 2000}
                      </span>
                    </RowListItem>
                  ))}
                </RowList>
              </WorkspacePanel>

              <WorkspacePanel
                className="flex-1"
                bodyClassName="flex flex-col gap-4 p-4"
                head={
                  <div className="text-lg font-bold text-ink">
                    {t('gallery:workspace.payTitle')}
                  </div>
                }
              >
                <MethodTiles<'cash' | 'mtn' | 'orange'>
                  ariaLabel={t('gallery:workspace.methodsLabel')}
                  value={gMethod}
                  onChange={setGMethod}
                  options={[
                    { value: 'cash', label: t('gallery:v116.cash') },
                    { value: 'mtn', label: t('gallery:v116.mtn') },
                    { value: 'orange', label: t('gallery:v116.orange') },
                  ]}
                />
                <ShiftSteps
                  steps={[
                    { label: t('gallery:v116.shiftClosed'), state: 'done' },
                    { label: t('gallery:v116.reportSent'), state: 'current' },
                    { label: t('gallery:v116.cashWaiting'), state: 'waiting' },
                  ]}
                />
                <Fold
                  title={t('gallery:workspace.foldTitle')}
                  summary="2"
                  defaultOpen
                >
                  <div className="px-1 text-table text-ink-quiet">
                    {t('gallery:workspace.foldBody')}
                  </div>
                </Fold>
              </WorkspacePanel>
            </Workspace>
          </section>
        </div>

        <Popup
          open={gPopupOpen}
          title={t('gallery:workspace.popupTitle')}
          subtitle={t('gallery:workspace.popupSub')}
          size="md"
          closeLabel={t('common:actions.close')}
          onClose={() => setGPopupOpen(false)}
          footer={
            <>
              <Button
                type="button"
                variant="other"
                onClick={() => setGPopupOpen(false)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button
                type="button"
                variant="main"
                onClick={() => setGPopupOpen(false)}
              >
                {t('common:actions.save')}
              </Button>
            </>
          }
        >
          <p className="text-table text-ink-quiet">
            {t('gallery:workspace.popupBody')}
          </p>
        </Popup>

        <NotificationPanel
          open={gBellOpen}
          title={t('gallery:v116.openBell')}
          markAllLabel={t('gallery:v116.markAllRead')}
          closeLabel={t('gallery:v116.closeBell')}
          onMarkAllRead={() => setGBellOpen(false)}
          onClose={() => setGBellOpen(false)}
          hasUnread
          emptyText={t('gallery:v116.emptyNotes')}
          groups={[
            {
              id: 'today',
              label: t('gallery:v116.today'),
              items: [
                {
                  id: 'n1',
                  icon: <Package />,
                  iconTone: 'main',
                  title: t('gallery:v116.noteOneTitle'),
                  detail: t('gallery:v116.noteOneDetail'),
                  time: '09:22',
                  unread: true,
                  actionLabel: t('gallery:v116.noteOneAction'),
                  onAction: () => setGBellOpen(false),
                },
                {
                  id: 'n2',
                  icon: <Wallet />,
                  title: t('gallery:v116.noteTwoTitle'),
                  detail: t('gallery:v116.noteTwoDetail'),
                  time: '08:20',
                  done: true,
                },
              ],
            },
          ]}
        />

        <FeedbackViewport
          store={galleryFeedback}
          className="fixed inset-x-0 bottom-6 z-40"
        />
      </div>
    </TooltipProvider>
  )
}
export default GalleryPage
