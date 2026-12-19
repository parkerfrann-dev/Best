export type Timeframe = '1m' | '3m' | '5m' | '15m' | '1h' | '4h' | '1d';

export type DataSource = 'binance' | 'yahoo' | 'deriv' | 'simulated';

export type DerivSymbol = 'cryBTCUSD' | 'cryETHUSD' | 'R_100' | 'R_75' | 'R_50' | '1HZ100V';

export interface Candle {
  time: number; // Unix seconds UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketFeedResult {
  symbol: string;
  interval: Timeframe;
  source: DataSource;
  candles: Candle[];
  fetchedAt: string;
  volumeIsProxy?: boolean;
  notice?: string;
}

export interface SessionInfo {
  id: 'asia' | 'london' | 'overlap' | 'ny' | 'close';
  name: string;
  shortName: string;
  windowUtc: string;
  isKillzone: boolean;
  killzoneLabel: string | null;
  minutesRemaining: number;
  utcTimeString: string;
  description: string;
}

export interface LiquidityLevel {
  id: string;
  type: 'EQH' | 'EQL';
  price: number;
  touches: number;
  firstTime: number;
  lastTime: number;
  swept: boolean;
}

export interface FairValueGap {
  id: string;
  direction: 'bullish' | 'bearish';
  top: number;
  bottom: number;
  midpoint: number; // 50% CE
  sizePct: number;
  time: number; // candle index 2 (displacement completion)
  barIndex: number;
  mitigation: 'active' | 'partial' | 'mitigated';
  mitigatedTime?: number;
}

export interface OrderBlock {
  id: string;
  direction: 'bullish' | 'bearish';
  top: number;
  bottom: number;
  time: number;
  barIndex: number;
  impulsePct: number;
  mitigated: boolean;
}

export interface StructureEvent {
  id: string;
  kind: 'BOS' | 'CHoCH';
  direction: 'bullish' | 'bearish';
  price: number;
  time: number;
  barIndex: number;
}

export interface SmcAnalysis {
  bias: 'alcista' | 'bajista' | 'rango';
  atr: number;
  swingsHigh: Array<{ index: number; time: number; price: number }>;
  swingsLow: Array<{ index: number; time: number; price: number }>;
  liquidity: LiquidityLevel[];
  fvgs: FairValueGap[];
  orderBlocks: OrderBlock[];
  structure: StructureEvent[];
  lastStructure: StructureEvent | null;
}

export interface DxyMacroFilter {
  correlation: number; // -1 to +1 (expected negative for inverse)
  dxyPrice: number;
  dxyChangePct: number;
  btcChangePct: number;
  dxyTrend: 'alcista' | 'bajista' | 'lateral';
  btcTrend: 'alcista' | 'bajista' | 'lateral';
  alignment: 'confluencia_alcista' | 'confluencia_bajista' | 'divergencia_alcista' | 'divergencia_bajista' | 'neutral';
  label: string;
  summary: string;
  alignedBars: number;
}

export type BacktestMode = 'CANDLE_CLOSE' | 'ZONE_CLOSE' | 'TRANSITION' | 'FVG_LEGACY';

export type BacktestSessionFilter = 'all' | 'killzone' | 'post_asia';

export type BacktestSessionBucket =
  | 'asia'
  | 'frankfurt'
  | 'london'
  | 'overlap'
  | 'ny'
  | 'close';

export type BacktestLossReason =
  | 'SL temprano'
  | 'Falta de timing'
  | 'Bloqueo HTF'
  | 'Whipsaw'
  | 'SL estructural';

export interface BacktestTrade {
  id: string;
  mode: BacktestMode;
  patternLabel: string;
  fvgId: string;
  direction: 'long' | 'short';
  entryTime: number;
  exitTime?: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  outcome: 'win' | 'loss' | 'open';
  rMultiple: number;
  fvgSizePct: number;
  entryMode: 'midpoint' | 'edge';
  filterNotes: string;
  sessionBucket?: BacktestSessionBucket;
  barsHeld?: number;
  lossReason?: BacktestLossReason;
}

export interface BacktestModeMetrics {
  mode: BacktestMode;
  label: string;
  total: number;
  wins: number;
  losses: number;
  open: number;
  winRate: number;
  netR: number;
  expectancyR: number;
  maxDrawdownR: number;
  profitFactor: number | null;
  blockedByHtf: number;
  blockedByTiming: number;
  blockedBySession: number;
  blockedByVolRsi: number;
  blockedByIct?: number;
  dominantLossReason?: BacktestLossReason | 'Sin pérdidas';
}

export interface BacktestSessionBreakdown {
  bucket: BacktestSessionBucket;
  label: string;
  windowUtc: string;
  total: number;
  wins: number;
  losses: number;
  open: number;
  winRate: number;
  expectancyR: number;
  netR: number;
  maxDrawdownR: number;
  profitFactor: number | null;
  dominantLossReason: BacktestLossReason | 'Sin pérdidas';
}

export interface BacktestComboSummary {
  key: string;
  mode: BacktestMode;
  modeLabel: string;
  rr: number;
  sessionFilter: BacktestSessionFilter;
  total: number;
  closed: number;
  winRate: number;
  expectancyR: number;
  netR: number;
  maxDrawdownR: number;
  profitFactor: number | null;
  dominantLossReason: BacktestLossReason | 'Sin pérdidas';
  smallSample: boolean;
}

export interface BacktestOverfittingReport {
  sampleLevel: 'insuficiente' | 'pequena' | 'moderada' | 'solida';
  closedTrades: number;
  singleSessionDominant: boolean;
  dominantSessionLabel: string | null;
  dominantSessionSharePct: number;
  isSimulatedData: boolean;
  requiresClosedCandleValidation: boolean;
  warnings: string[];
}

export interface BacktestTraceParameters {
  pair: string;
  timeframeLabel: string;
  feedSource: string;
  isSimulated: boolean;
  closedCandlesOnly: boolean;
  evaluatedClosedCandles: number;
  mode: BacktestMode;
  rr: number;
  entryMode: 'midpoint' | 'edge';
  trendOnly: boolean;
  sessionFilter: BacktestSessionFilter;
  activeSessionsCovered: string[];
  asiaPattern: string;
  asiaLevels: {
    ah: number | null;
    al: number | null;
    aml: number | null;
    dailyOpen: number | null;
  };
  inducement: {
    dominantTier: string;
    htfBlocked: boolean;
    blockOnMayorInducement: boolean;
    countsByTier: { mayor: number; medium: number; minor: number };
  };
  pullbackTiming: {
    filterRequired: boolean;
    currentlyOk: boolean | null;
  };
  vector: {
    detected: boolean;
    direction: string;
    prioritizeS2d: boolean;
    maxRvol: number | null;
  };
  volumeRsi: {
    filterRequired: boolean;
    currentRvol: number | null;
    recentSpikes: number | null;
    currentRsi: number | null;
    lastDivergence: string | null;
  };
  cooldownRule: string;
  ictContext?: {
    pdZone: IctPdZone;
    pdPct: number;
    cisd: 'bullish' | 'bearish' | null;
    ifvg: 'bullish' | 'bearish' | null;
    lrlrDirection: 'bullish' | 'bearish' | 'none';
    lrlrCount: number;
    lrlrTargetPrice: number | null;
    macroCaution: boolean;
    macroWindowLabel: string | null;
    dataHigh: number | null;
    dataLow: number | null;
    smtNote: string;
    filtersEnabled: IctFilterFlags;
  };
}

export type IctPdZone = 'premium' | 'discount' | 'equilibrium';

export interface IctMacroFlag {
  inCautionWindow: boolean;
  windowLabel: string | null;
  detail: string;
}

export interface IctContextSnapshot {
  pdZone: IctPdZone;
  pdPct: number;
  rangeHigh: number | null;
  rangeLow: number | null;
  equilibrium: number | null;
  cisd: 'bullish' | 'bearish' | null;
  ifvg: 'bullish' | 'bearish' | null;
  lrlr: {
    direction: 'bullish' | 'bearish' | 'none';
    count: number;
    targetPrice: number | null;
  };
  macro: IctMacroFlag;
  dataHigh: number | null;
  dataLow: number | null;
  smtNote: string;
}

export interface IctFilterFlags {
  pd: boolean;
  cisd: boolean;
  ifvg: boolean;
  avoidMacro: boolean;
}

export interface BacktestPresetParams {
  mode: BacktestMode;
  rr: number;
  entryMode: 'midpoint' | 'edge';
  trendOnly: boolean;
  sessionFilter: BacktestSessionFilter;
  blockOnMayorInducement: boolean;
  requirePullbackTiming: boolean;
  requireVolOrRsi: boolean;
  ictFilters?: IctFilterFlags;
}

export interface BacktestAiPreset {
  id: string;
  title: string;
  rationale: string;
  expectedEffect: string;
  riskNote: string;
  params: BacktestPresetParams;
}

export interface BacktestAiAdvice {
  diagnosis: string;
  keyFindings: string[];
  mainRisk: string;
  presets: BacktestAiPreset[];
  model: string;
  generatedAt: string;
}

export interface BacktestResult {
  mode: BacktestMode;
  rr: number;
  entryMode: 'midpoint' | 'edge';
  trendOnly: boolean;
  sessionFilter: BacktestSessionFilter;
  blockOnMayorInducement: boolean;
  requirePullbackTiming: boolean;
  requireVolOrRsi: boolean;
  total: number;
  wins: number;
  losses: number;
  open: number;
  winRate: number;
  netR: number;
  expectancyR: number;
  maxDrawdownR: number;
  profitFactor: number | null;
  blockedByHtf: number;
  blockedByTiming: number;
  blockedBySession: number;
  blockedByVolRsi: number;
  blockedByIct: number;
  ictFilters: IctFilterFlags;
  ictContext: IctContextSnapshot;
  evaluatedClosedCandles: number;
  trades: BacktestTrade[];
  equityCurve: Array<{ time: number; equity: number }>;
  modeComparison: BacktestModeMetrics[];
  lossBreakdown: Record<BacktestLossReason, number>;
  dominantLossReason: BacktestLossReason | 'Sin pérdidas';
  sessionBreakdown: BacktestSessionBreakdown[];
  combinationGrid: BacktestComboSummary[];
  overfitting: BacktestOverfittingReport;
  trace?: BacktestTraceParameters;
}

export interface ChartOverlays {
  eqhl: boolean;
  fvg: boolean;
  ob: boolean;
  structure: boolean;
  kairos: boolean;
}

export interface ServerStatus {
  geminiConfigured: boolean;
  discordEnvConfigured: boolean;
  derivAppIdConfigured?: boolean;
  derivTokenConfigured?: boolean;
  derivAppId?: string;
}

export type ConnectionCheckStatus = 'idle' | 'testing' | 'ok' | 'error' | 'simulated';

export interface ConnectionCheckResult {
  service: 'deriv' | 'market_backup' | 'ai' | 'discord';
  status: 'ok' | 'error' | 'simulated';
  latencyMs?: number;
  detail: string;
  price?: number;
  checkedAt: string;
}

export type PngAlertPolicy = 'ready_caution' | 'all';

export interface RsiPoint {
  time: number;
  value: number;
}

export interface VolumePoint {
  time: number;
  volume: number;
  avgVolume: number;
  rvol: number;
  isSpike: boolean;
  buyRatioPct: number;
  sellRatioPct: number;
  deltaSign: 'buy' | 'sell';
}

export interface RsiDivergence {
  id: string;
  kind: 'bullish' | 'bearish';
  time: number;
  barIndex: number;
  price: number;
  prevPrice: number;
  rsi: number;
  prevRsi: number;
}

export interface QuantitativeOverlay {
  rsiSeries: RsiPoint[];
  volumeSeries: VolumePoint[];
  divergences: RsiDivergence[];
  currentRsi: number;
  currentRvol: number;
  avgBuyRatioPct: number;
  avgSellRatioPct: number;
  recentSpikes: number;
  lastDivergence: RsiDivergence | null;
}

export interface ZoneConfirmation {
  id: string;
  timeframe: 'M5' | 'M3' | 'M1';
  zoneType: 'OB Demanda' | 'OB Oferta' | 'EQH' | 'EQL';
  priceRangeLabel: string;
  direction: 'bullish' | 'bearish';
  rvol: number;
  hasVolumeSpike: boolean;
  buyPct: number;
  sellPct: number;
  divergenceLabel: string;
  hasAlignedDivergence: boolean;
  verdict: 'Confirmada' | 'En observación' | 'Filtrada';
  reason: string;
}

export interface MtfVerdict {
  state: 'long_aligned' | 'short_aligned' | 'wait_confirmation' | 'filtered_false';
  headline: string;
  summary: string;
  m5Bias: 'alcista' | 'bajista' | 'rango';
  m1Bias: 'alcista' | 'bajista' | 'rango';
  alignedZonesCount: number;
  filteredZonesCount: number;
}

export type AsiaPattern = 'Alcista' | 'Bajista' | 'Rango';

export type KairosScenario =
  | 'London Knockout'
  | 'Retail Heaven'
  | 'Asia Whipsaw / Cycle and Destroy'
  | 'Consolidación Post-Asia';

export type InducementTier = 'Mayor' | 'Medium' | 'Minor';

export type KairosTriggerKind =
  | 'Cierre de Vela'
  | 'Cierre de Zona'
  | 'Transición'
  | 'Ninguno';

export type KairosAlertState = 'READY' | 'WATCH' | 'CAUTION' | 'BLOCKED';

export interface KairosDailyLevels {
  dailyOpen: number | null;
  asiaHigh: number | null;
  asiaLow: number | null;
  asiaMidline: number | null;
  asiaIsPreviousSession: boolean;
  asiaHighSwept: boolean;
  asiaLowSwept: boolean;
  frankfurtSweptHigh: boolean;
  frankfurtSweptLow: boolean;
  pdh: number | null;
  pdl: number | null;
  wh: number | null;
  wl: number | null;
  htfEqh: number | null;
  htfEql: number | null;
}

export interface InducementEvent {
  id: string;
  tier: InducementTier;
  formation?: 'VOL/VEL' | 'Miniciclo AMD';
  label: string;
  price: number;
  direction: 'bullish_sweep' | 'bearish_sweep'; // bullish_sweep = swept low looking up; bearish_sweep = swept high looking down
  time: number;
  active: boolean;
}

export interface KairosVectorInfo {
  detected: boolean;
  direction: 'bullish' | 'bearish' | 'none';
  consecutiveBars: number;
  maxRvol: number;
  prioritizeS2d?: boolean;
  note: string;
}

export interface KairosTriggerInfo {
  kind: KairosTriggerKind;
  direction: 'long' | 'short' | 'none';
  confirmed: boolean;
  candleTime: number | null;
  poiId: string;
  poiLabel: string;
  detail: string;
}

export interface KairosAnalysis {
  levels: KairosDailyLevels;
  asiaPattern: AsiaPattern;
  scenario: KairosScenario;
  scenarioNote: string;
  inducements: InducementEvent[];
  dominantInducementTier: InducementTier | 'Ninguno';
  htfBlocked: boolean;
  htfBlockReason: string | null;
  pullbackTimingOk: boolean;
  pullbackTimingNote: string;
  vector: KairosVectorInfo;
  trigger: KairosTriggerInfo;
  alertState: KairosAlertState;
  actionShort: string;
  lastClosedCandleTime: number | null;
}

export type WatcherAiVerdict = 'Confirmar' | 'Observar' | 'Descartar';

export type WatcherAiFallback = 'block' | 'send_technical';

export interface WatcherAiReview {
  verdict: WatcherAiVerdict;
  summaryLines: string[];
  summaryText: string;
  reason: string;
  model: string;
  generatedAt: string;
  pair: string;
  execTf: '1m' | '3m';
  direction: 'long' | 'short' | 'none';
  closedCandleTime: number;
}

export interface WatcherStatusSnapshot {
  state: 'idle' | 'analyzing' | 'sent' | 'discarded' | 'blocked' | 'error';
  message: string;
  updatedAtUtc: string | null;
}

export interface KairosAlertLogEntry {
  id: string;
  timestampUtc: string;
  state: KairosAlertState;
  pair: string;
  execTf: '1m' | '3m';
  poiKey: string;
  status: 'enviada' | 'suprimida' | 'error' | 'prueba';
  detail: string;
  imageAttached?: boolean;
  aiVerdict?: WatcherAiVerdict | 'Sin resumen IA';
}

export type OrderBookMarket = 'futures' | 'spot';

export type OrderBookGrouping = 10 | 50 | 100 | 250;

export type OrderBookStatus = 'live' | 'degraded' | 'offline';

export interface OrderBookLevel {
  price: number;
  qty: number;
  notional: number;
  cumulativeQty: number;
  cumulativeNotional: number;
  depthPct: number;
  isWall: boolean;
}

export interface OrderBookImbalanceRange {
  rangePct: number;
  bidQty: number;
  askQty: number;
  bidNotional: number;
  askNotional: number;
  imbalancePct: number; // positive = bid heavy, negative = ask heavy
}

export type OrderBookWallStatus = 'nueva' | 'persistente' | 'retirada' | 'tocada';

export interface OrderBookWall {
  id: string;
  side: 'bid' | 'ask';
  price: number;
  distancePct: number;
  notional: number;
  peakNotional: number;
  ratioToMedian: number;
  seenCount: number;
  ageSec: number;
  status: OrderBookWallStatus;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface OrderBookDeltaWindow {
  windowSec: number;
  buyQty: number;
  sellQty: number;
  netQty: number;
  buyNotional: number;
  sellNotional: number;
  netNotional: number;
  buyPct: number;
  sellPct: number;
  tradeCount: number;
  coverageSec: number;
  available: boolean;
}

export interface OrderBookCompactSummary {
  market: OrderBookMarket;
  marketLabel: string;
  status: OrderBookStatus;
  midPrice: number;
  spreadUsd: number;
  spreadBps: number;
  imbalance05Pct: number;
  imbalance10Pct: number;
  nearestWallAbove: { price: number; notionalM: number; status: OrderBookWallStatus } | null;
  nearestWallBelow: { price: number; notionalM: number; status: OrderBookWallStatus } | null;
  delta1mNetNotionalK: number | null;
  delta5mNetNotionalK: number | null;
  delta1mBuyPct: number | null;
  delta5mBuyPct: number | null;
  updatedAt: string;
}

export type OrderBookTriggerSource = 'manual' | 'movement';

export interface OrderBookSnapshot {
  symbol: 'BTCUSDT';
  market: OrderBookMarket;
  marketLabel: string;
  status: OrderBookStatus;
  notice?: string;
  group: OrderBookGrouping;
  cacheMs: number;
  cached: boolean;
  triggerSource: OrderBookTriggerSource;
  triggerReason?: string | null;
  fetchedAt: string;
  ageMs: number;
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  spreadUsd: number;
  spreadBps: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  imbalance: {
    pct05: OrderBookImbalanceRange;
    pct10: OrderBookImbalanceRange;
  };
  walls: {
    active: OrderBookWall[];
    vanished: OrderBookWall[];
    nearestAbove: OrderBookWall | null;
    nearestBelow: OrderBookWall | null;
  };
  delta: {
    m1: OrderBookDeltaWindow;
    m5: OrderBookDeltaWindow;
  };
  summary: OrderBookCompactSummary;
}

export type WatcherRadarOutcome =
  | 'enviada'
  | 'descartada_ia'
  | 'observar_ia'
  | 'bloqueada'
  | 'espera'
  | 'error'
  | 'sin_resumen_ia';

export interface WatcherRadarFilters {
  session: string;
  sessionOk: boolean;
  htfBlocked: boolean;
  htfReason: string | null;
  inducement: string;
  triggerKind: string;
  triggerDirection: string;
  triggerConfirmed: boolean;
}

export interface WatcherRadarEntry {
  id: string;
  timestampUtc: string;
  pair: string;
  execTf: '1m' | '3m';
  dataOrigin: 'real' | 'simulado';
  sourceLabel: string;
  closedCandleTimeUtc: string | null;
  closedPrice: number | null;
  alertState: KairosAlertState;
  filters: WatcherRadarFilters;
  outcome: WatcherRadarOutcome;
  reason: string;
  aiVerdict: WatcherAiVerdict | 'Sin resumen IA' | null;
  aiSummaryShort: string | null;
  orderBookTriggered: boolean;
  orderBookStatus: 'ok' | 'error' | 'omitido';
}

export interface WatcherTelemetrySnapshot {
  latest: WatcherRadarEntry | null;
  history: WatcherRadarEntry[];
}

export type AppView = 'terminal' | 'mtf' | 'orderbook' | 'backtest' | 'ai' | 'apis' | 'export';
