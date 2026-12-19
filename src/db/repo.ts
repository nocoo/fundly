/**
 * 数据库连接 + Repository
 */

import { Database } from 'bun:sqlite';

import { logger } from '../utils/logger.ts';
import type {
  FetchLogEntry,
  FundPerformance,
  MoneyYieldPoint,
  NavPoint,
  PingzhongData,
  RawFundListRow,
} from '../utils/types.ts';
import { isMvpFundType } from '../utils/types.ts';
import { SCHEMA_DDL, SCHEMA_VERSION } from './schema.ts';

export const DEFAULT_DB_PATH = 'data/fundly.db';

export function openDb(path: string = DEFAULT_DB_PATH): Database {
  const db = new Database(path, { create: true });
  // 性能优化
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA temp_store = MEMORY');
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

/** 初始化 schema（幂等） */
export function ensureGrandTotalColumn(db: Database): void {
  const cols = db.query('PRAGMA table_info(fund_trend_extra)').all() as Array<{ name: string }>;
  if (cols.length === 0) return;
  if (cols.some((col) => col.name === 'grand_total_json')) return;
  db.exec('ALTER TABLE fund_trend_extra ADD COLUMN grand_total_json TEXT');
}

export function ensurePerformanceRankStatsColumn(db: Database): void {
  const cols = db.query('PRAGMA table_info(fund_performance)').all() as Array<{ name: string }>;
  if (cols.some((col) => col.name === 'rank_stats_json')) return;
  db.exec('ALTER TABLE fund_performance ADD COLUMN rank_stats_json TEXT');
}

const BASIC_INFO_DUP_COLS = [
  'established_date',
  'fund_manager',
  'fund_company',
  'fund_scale',
  'scale_date',
  'fee_rate',
] as const;

export function dropBasicInfoDuplicateColumns(db: Database): void {
  const cols = new Set(
    (db.query('PRAGMA table_info(fund_basic_info)').all() as Array<{ name: string }>).map(
      (col) => col.name,
    ),
  );
  for (const col of BASIC_INFO_DUP_COLS) {
    if (cols.has(col)) db.exec(`ALTER TABLE fund_basic_info DROP COLUMN ${col}`);
  }
}

export function initSchema(db: Database): void {
  db.transaction(() => {
    for (const ddl of SCHEMA_DDL) {
      db.exec(ddl);
    }
    ensurePerformanceRankStatsColumn(db);
    ensureGrandTotalColumn(db);
    dropBasicInfoDuplicateColumns(db);
    // 记录版本
    const existing = db
      .query('SELECT version FROM schema_version WHERE version = ?')
      .get(SCHEMA_VERSION);
    if (!existing) {
      db.query(
        'INSERT INTO schema_version (version, applied_at, description) VALUES (?, ?, ?)',
      ).run(SCHEMA_VERSION, Date.now(), 'initial schema');
      logger.info('schema initialized', { version: SCHEMA_VERSION });
    }
  })();
}

// ============================================================
// fund_basic_info
// ============================================================

const UPSERT_FUND_BASIC = `
  INSERT INTO fund_basic_info (
    fund_code, fund_name, fund_type, pinyin_abbr, pinyin_full,
    in_mvp_pool, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code) DO UPDATE SET
    fund_name = excluded.fund_name,
    fund_type = excluded.fund_type,
    pinyin_abbr = excluded.pinyin_abbr,
    pinyin_full = excluded.pinyin_full,
    in_mvp_pool = excluded.in_mvp_pool,
    updated_at = excluded.updated_at
`;

/** 批量 upsert 基金列表；返回写入条数 */
export function upsertFundList(db: Database, rows: readonly RawFundListRow[]): number {
  const now = Date.now();
  const stmt = db.prepare(UPSERT_FUND_BASIC);

  const tx = db.transaction((batch: readonly RawFundListRow[]) => {
    let count = 0;
    for (const r of batch) {
      stmt.run(
        r.fundCode,
        r.fundName,
        r.fundType,
        r.pinyinAbbr,
        r.pinyinFull,
        isMvpFundType(r.fundType) ? 1 : 0,
        now,
        now,
      );
      count += 1;
    }
    return count;
  });

  return tx(rows);
}

export function countFunds(db: Database, options: { mvpOnly?: boolean } = {}): number {
  const sql = options.mvpOnly
    ? 'SELECT COUNT(*) as n FROM fund_basic_info WHERE in_mvp_pool = 1'
    : 'SELECT COUNT(*) as n FROM fund_basic_info';
  const row = db.query(sql).get() as { n: number } | null;
  return row?.n ?? 0;
}

export function listMvpFundCodes(db: Database): string[] {
  const rows = db
    .query('SELECT fund_code FROM fund_basic_info WHERE in_mvp_pool = 1 ORDER BY fund_code')
    .all() as { fund_code: string }[];
  return rows.map((r) => r.fund_code);
}

/** 列出 MVP 池中尚未抓过 performance 的基金代码（增量续跑用） */
export function listMvpFundCodesMissingPerformance(db: Database): string[] {
  const rows = db
    .query(
      `SELECT b.fund_code FROM fund_basic_info b
       WHERE b.in_mvp_pool = 1
         AND NOT EXISTS (SELECT 1 FROM fund_performance p WHERE p.fund_code = b.fund_code)
       ORDER BY b.fund_code`,
    )
    .all() as { fund_code: string }[];
  return rows.map((r) => r.fund_code);
}

// ============================================================
// fund_performance
// ============================================================

const UPSERT_PERFORMANCE = `
  INSERT INTO fund_performance (
    fund_code,
    return_1m, return_3m, return_6m, return_1y, return_2y, return_3y, return_5y,
    return_ytd, return_since_start,
    rank_pct_1m, rank_pct_3m, rank_pct_6m, rank_pct_1y, rank_pct_2y, rank_pct_3y, rank_pct_5y,
    data_date, updated_at
  ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code) DO UPDATE SET
    return_1m = excluded.return_1m,
    return_3m = excluded.return_3m,
    return_6m = excluded.return_6m,
    return_1y = excluded.return_1y,
    return_ytd = excluded.return_ytd,
    return_since_start = excluded.return_since_start,
    data_date = excluded.data_date,
    updated_at = excluded.updated_at
`;

export function upsertPerformance(db: Database, perf: FundPerformance): void {
  db.prepare(UPSERT_PERFORMANCE).run(
    perf.fundCode,
    perf.return1m,
    perf.return3m,
    perf.return6m,
    perf.return1y,
    perf.returnYtd,
    perf.returnSinceStart,
    perf.rankPct1m,
    perf.rankPct3m,
    perf.rankPct6m,
    perf.rankPct1y,
    perf.rankPct2y,
    perf.rankPct3y,
    perf.rankPct5y,
    perf.dataDate,
    Date.now(),
  );
}

// ============================================================
// fund_nav
// ============================================================

const UPSERT_NAV = `
  INSERT INTO fund_nav (fund_code, nav_date, unit_nav, acc_nav, daily_return)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(fund_code, nav_date) DO UPDATE SET
    unit_nav = excluded.unit_nav,
    acc_nav = excluded.acc_nav,
    daily_return = excluded.daily_return
`;

/** 批量写入某基金的净值序列；返回写入条数 */
export function upsertNavPoints(
  db: Database,
  fundCode: string,
  points: readonly NavPoint[],
): number {
  const stmt = db.prepare(UPSERT_NAV);
  const tx = db.transaction((batch: readonly NavPoint[]) => {
    let count = 0;
    for (const p of batch) {
      stmt.run(fundCode, p.navDate, p.unitNav, p.accNav, p.dailyReturn);
      count += 1;
    }
    return count;
  });
  return tx(points);
}

const UPSERT_MONEY_YIELD = `
  INSERT INTO fund_money_yield (fund_code, nav_date, million_income, seven_day_yield)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(fund_code, nav_date) DO UPDATE SET
    million_income = excluded.million_income,
    seven_day_yield = excluded.seven_day_yield
`;

export function upsertMoneyYield(
  db: Database,
  fundCode: string,
  points: readonly MoneyYieldPoint[],
): number {
  if (points.length === 0) return 0;
  const stmt = db.prepare(UPSERT_MONEY_YIELD);
  const tx = db.transaction((batch: readonly MoneyYieldPoint[]) => {
    let count = 0;
    for (const p of batch) {
      stmt.run(fundCode, p.navDate, p.millionIncome, p.sevenDayYield);
      count += 1;
    }
    return count;
  });
  return tx(points);
}

export function countMoneyYield(db: Database, fundCode?: string): number {
  if (fundCode) {
    const row = db
      .query('SELECT COUNT(*) as n FROM fund_money_yield WHERE fund_code = ?')
      .get(fundCode) as { n: number } | null;
    return row?.n ?? 0;
  }
  const row = db.query('SELECT COUNT(*) as n FROM fund_money_yield').get() as { n: number } | null;
  return row?.n ?? 0;
}

export function listMoneyFundCodes(db: Database): string[] {
  const rows = db
    .query(
      `SELECT fund_code FROM fund_basic_info
       WHERE fund_type LIKE '货币型%'
       ORDER BY fund_code`,
    )
    .all() as Array<{ fund_code: string }>;
  return rows.map((row) => row.fund_code);
}

export function countNavPoints(db: Database, fundCode?: string): number {
  if (fundCode) {
    const row = db
      .query('SELECT COUNT(*) as n FROM fund_nav WHERE fund_code = ?')
      .get(fundCode) as { n: number } | null;
    return row?.n ?? 0;
  }
  const row = db.query('SELECT COUNT(*) as n FROM fund_nav').get() as { n: number } | null;
  return row?.n ?? 0;
}

/** 返回全库最新净值日期（YYYY-MM-DD）；空库返回 null */
export function latestNavDate(db: Database): string | null {
  const row = db.query('SELECT MAX(nav_date) as d FROM fund_nav').get() as {
    d: string | null;
  } | null;
  return row?.d ?? null;
}

// ============================================================
// fund_trend_extra
// ============================================================

const UPSERT_TREND_EXTRA = `
  INSERT INTO fund_trend_extra (
    fund_code, asset_allocation_json, scale_history_json,
    holder_structure_json, ranking_trend_json, performance_5d_json, grand_total_json, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code) DO UPDATE SET
    asset_allocation_json = excluded.asset_allocation_json,
    scale_history_json = excluded.scale_history_json,
    holder_structure_json = excluded.holder_structure_json,
    ranking_trend_json = excluded.ranking_trend_json,
    performance_5d_json = excluded.performance_5d_json,
    grand_total_json = excluded.grand_total_json,
    updated_at = excluded.updated_at
`;

export function upsertTrendExtra(db: Database, data: PingzhongData): void {
  db.prepare(UPSERT_TREND_EXTRA).run(
    data.fundCode,
    data.extra.assetAllocationJson,
    data.extra.scaleHistoryJson,
    data.extra.holderStructureJson,
    data.extra.rankingTrendJson,
    data.extra.performance5dJson,
    data.extra.grandTotalJson,
    Date.now(),
  );
}

// ============================================================
// fetch_log
// ============================================================

export function writeFetchLog(db: Database, entry: FetchLogEntry): void {
  db.prepare(
    `INSERT INTO fetch_log
      (fund_code, source, endpoint, status, http_code, error_msg, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.fundCode,
    entry.source,
    entry.endpoint,
    entry.status,
    entry.httpCode,
    entry.errorMsg,
    entry.durationMs,
    Date.now(),
  );
}

// ============================================================
// fund_risk_metrics
// ============================================================

export interface RiskMetricsRow {
  fundCode: string;
  dataDate: string | null;
  volatility1y: number | null;
  volatility3y: number | null;
  volatility5y: number | null;
  maxDrawdown1y: number | null;
  maxDrawdown3y: number | null;
  maxDrawdown5y: number | null;
  maxDrawdownAll: number | null;
  sharpe1y: number | null;
  sharpe3y: number | null;
  sharpe5y: number | null;
  sortino1y: number | null;
  sortino3y: number | null;
  calmar1y: number | null;
  calmar3y: number | null;
  annualReturn1y: number | null;
  annualReturn3y: number | null;
  annualReturn5y: number | null;
  navSamples1y: number;
  navSamples3y: number;
  navSamples5y: number;
}

const UPSERT_RISK = `
  INSERT INTO fund_risk_metrics (
    fund_code, data_date,
    volatility_1y, volatility_3y, volatility_5y,
    max_drawdown_1y, max_drawdown_3y, max_drawdown_5y, max_drawdown_all,
    sharpe_1y, sharpe_3y, sharpe_5y,
    sortino_1y, sortino_3y,
    calmar_1y, calmar_3y,
    annual_return_1y, annual_return_3y, annual_return_5y,
    nav_samples_1y, nav_samples_3y, nav_samples_5y,
    updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code) DO UPDATE SET
    data_date          = excluded.data_date,
    volatility_1y      = excluded.volatility_1y,
    volatility_3y      = excluded.volatility_3y,
    volatility_5y      = excluded.volatility_5y,
    max_drawdown_1y    = excluded.max_drawdown_1y,
    max_drawdown_3y    = excluded.max_drawdown_3y,
    max_drawdown_5y    = excluded.max_drawdown_5y,
    max_drawdown_all   = excluded.max_drawdown_all,
    sharpe_1y          = excluded.sharpe_1y,
    sharpe_3y          = excluded.sharpe_3y,
    sharpe_5y          = excluded.sharpe_5y,
    sortino_1y         = excluded.sortino_1y,
    sortino_3y         = excluded.sortino_3y,
    calmar_1y          = excluded.calmar_1y,
    calmar_3y          = excluded.calmar_3y,
    annual_return_1y   = excluded.annual_return_1y,
    annual_return_3y   = excluded.annual_return_3y,
    annual_return_5y   = excluded.annual_return_5y,
    nav_samples_1y     = excluded.nav_samples_1y,
    nav_samples_3y     = excluded.nav_samples_3y,
    nav_samples_5y     = excluded.nav_samples_5y,
    updated_at         = excluded.updated_at
`;

export function upsertRiskMetrics(db: Database, row: RiskMetricsRow): void {
  db.prepare(UPSERT_RISK).run(
    row.fundCode,
    row.dataDate,
    row.volatility1y,
    row.volatility3y,
    row.volatility5y,
    row.maxDrawdown1y,
    row.maxDrawdown3y,
    row.maxDrawdown5y,
    row.maxDrawdownAll,
    row.sharpe1y,
    row.sharpe3y,
    row.sharpe5y,
    row.sortino1y,
    row.sortino3y,
    row.calmar1y,
    row.calmar3y,
    row.annualReturn1y,
    row.annualReturn3y,
    row.annualReturn5y,
    row.navSamples1y,
    row.navSamples3y,
    row.navSamples5y,
    Date.now(),
  );
}

export interface NavRow {
  navDate: string;
  unitNav: number;
  dailyReturn: number | null;
}

/** 拉某只基金的净值序列（升序） */
export function readDividends(db: Database, fundCode: string): DividendRow[] {
  return db
    .query(
      `SELECT fund_code AS fundCode, event_date AS eventDate, event_type AS eventType,
              dividend_per_share AS dividendPerShare, split_ratio AS splitRatio, remark
       FROM fund_dividend WHERE fund_code = ?`,
    )
    .all(fundCode) as DividendRow[];
}

export function readNav(db: Database, fundCode: string): NavRow[] {
  const rows = db
    .query(
      `SELECT nav_date as navDate, unit_nav as unitNav, daily_return as dailyReturn
       FROM fund_nav WHERE fund_code = ? ORDER BY nav_date ASC`,
    )
    .all(fundCode) as NavRow[];
  return rows;
}

/** 列出所有有净值序列的基金 code */
export function listFundCodesWithNav(db: Database): string[] {
  const rows = db.query('SELECT DISTINCT fund_code FROM fund_nav ORDER BY fund_code').all() as {
    fund_code: string;
  }[];
  return rows.map((r) => r.fund_code);
}

/** 列出所有基金 code（供卫星抓取遍历用） */
export function listAllFundCodes(db: Database): string[] {
  const rows = db.query('SELECT fund_code FROM fund_basic_info ORDER BY fund_code').all() as {
    fund_code: string;
  }[];
  return rows.map((r) => r.fund_code);
}

// ============================================================
// fund_dividend
// ============================================================

export interface DividendRow {
  fundCode: string;
  eventDate: string;
  eventType: 'dividend' | 'split';
  dividendPerShare: number | null;
  splitRatio: number | null;
  remark: string;
}

const UPSERT_DIVIDEND = `
  INSERT INTO fund_dividend (fund_code, event_date, event_type,
    dividend_per_share, split_ratio, remark, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code, event_date, event_type) DO UPDATE SET
    dividend_per_share = excluded.dividend_per_share,
    split_ratio        = excluded.split_ratio,
    remark             = excluded.remark,
    updated_at         = excluded.updated_at
`;

export function upsertDividends(db: Database, rows: readonly DividendRow[]): number {
  const stmt = db.prepare(UPSERT_DIVIDEND);
  const tx = db.transaction((batch: readonly DividendRow[]) => {
    let count = 0;
    for (const r of batch) {
      stmt.run(
        r.fundCode,
        r.eventDate,
        r.eventType,
        r.dividendPerShare,
        r.splitRatio,
        r.remark,
        Date.now(),
      );
      count += 1;
    }
    return count;
  });
  return tx(rows);
}

export function countDividends(db: Database): number {
  const row = db.query('SELECT COUNT(*) as n FROM fund_dividend').get() as { n: number } | null;
  return row?.n ?? 0;
}

// ============================================================
// fund_fees
// ============================================================

export interface FeesRow {
  fundCode: string;
  mgmtFeePct: number | null;
  custodianFeePct: number | null;
  salesServiceFeePct: number | null;
  subscriptionFeeMax: number | null;
  redemptionFeeMax: number | null;
  minSubscribeAmount: number | null;
  rawJson: string;
}

const UPSERT_FEES = `
  INSERT INTO fund_fees (fund_code, mgmt_fee_pct, custodian_fee_pct,
    sales_service_fee_pct, subscription_fee_max, redemption_fee_max,
    min_subscribe_amount, raw_json, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code) DO UPDATE SET
    mgmt_fee_pct         = excluded.mgmt_fee_pct,
    custodian_fee_pct    = excluded.custodian_fee_pct,
    sales_service_fee_pct= excluded.sales_service_fee_pct,
    subscription_fee_max = excluded.subscription_fee_max,
    redemption_fee_max   = excluded.redemption_fee_max,
    min_subscribe_amount = excluded.min_subscribe_amount,
    raw_json             = excluded.raw_json,
    updated_at           = excluded.updated_at
`;

export function upsertFees(db: Database, row: FeesRow): void {
  db.prepare(UPSERT_FEES).run(
    row.fundCode,
    row.mgmtFeePct,
    row.custodianFeePct,
    row.salesServiceFeePct,
    row.subscriptionFeeMax,
    row.redemptionFeeMax,
    row.minSubscribeAmount,
    row.rawJson,
    Date.now(),
  );
}

export function countFees(db: Database): number {
  const row = db.query('SELECT COUNT(*) as n FROM fund_fees').get() as { n: number } | null;
  return row?.n ?? 0;
}

// ============================================================
// fund_manager + fund_manager_link
// ============================================================

export interface ManagerLinkRow {
  fundCode: string;
  managerName: string;
  startDate: string;
  endDate: string | null;
  tenureDays: number | null;
  returnDuring: number | null;
}

const UPSERT_MANAGER = `
  INSERT INTO fund_manager (manager_id, name, company, updated_at)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(manager_id) DO UPDATE SET
    name       = excluded.name,
    company    = excluded.company,
    updated_at = excluded.updated_at
`;

const UPSERT_LINK = `
  INSERT INTO fund_manager_link (fund_code, manager_id, start_date,
    end_date, tenure_days, return_during, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code, manager_id, start_date) DO UPDATE SET
    end_date      = excluded.end_date,
    tenure_days   = excluded.tenure_days,
    return_during = excluded.return_during,
    updated_at    = excluded.updated_at
`;

/** 一次性写入某基金的所有经理任期 */
export function upsertManagerLinks(db: Database, rows: readonly ManagerLinkRow[]): number {
  const stmtMgr = db.prepare(UPSERT_MANAGER);
  const stmtLink = db.prepare(UPSERT_LINK);
  const tx = db.transaction((batch: readonly ManagerLinkRow[]) => {
    let n = 0;
    for (const r of batch) {
      const managerId = r.managerName; // 简易稳定键：仅名字
      stmtMgr.run(managerId, r.managerName, null, Date.now());
      stmtLink.run(
        r.fundCode,
        managerId,
        r.startDate,
        r.endDate,
        r.tenureDays,
        r.returnDuring,
        Date.now(),
      );
      n += 1;
    }
    return n;
  });
  return tx(rows);
}

export function countManagers(db: Database): number {
  const row = db.query('SELECT COUNT(*) as n FROM fund_manager').get() as { n: number } | null;
  return row?.n ?? 0;
}

export function countManagerLinks(db: Database): number {
  const row = db.query('SELECT COUNT(*) as n FROM fund_manager_link').get() as { n: number } | null;
  return row?.n ?? 0;
}

// ============================================================
// fund_portfolio
// ============================================================

export interface PortfolioRow {
  fundCode: string;
  reportDate: string;
  stockCode: string;
  stockName: string;
  holdPct: number | null;
  holdShares: number | null;
  holdValueWan: number | null;
}

const UPSERT_PORTFOLIO = `
  INSERT INTO fund_portfolio (fund_code, report_date, stock_code, stock_name,
    hold_pct, hold_shares, hold_value_wan, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(fund_code, report_date, stock_code) DO UPDATE SET
    stock_name      = excluded.stock_name,
    hold_pct        = excluded.hold_pct,
    hold_shares     = excluded.hold_shares,
    hold_value_wan  = excluded.hold_value_wan,
    updated_at      = excluded.updated_at
`;

export function upsertPortfolio(db: Database, rows: readonly PortfolioRow[]): number {
  const stmt = db.prepare(UPSERT_PORTFOLIO);
  const tx = db.transaction((batch: readonly PortfolioRow[]) => {
    let n = 0;
    for (const r of batch) {
      stmt.run(
        r.fundCode,
        r.reportDate,
        r.stockCode,
        r.stockName,
        r.holdPct,
        r.holdShares,
        r.holdValueWan,
        Date.now(),
      );
      n += 1;
    }
    return n;
  });
  return tx(rows);
}

export function countPortfolio(db: Database): number {
  const row = db.query('SELECT COUNT(*) as n FROM fund_portfolio').get() as { n: number } | null;
  return row?.n ?? 0;
}
