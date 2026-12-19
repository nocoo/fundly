import { Database } from 'bun:sqlite';
import { describe, expect, it } from 'bun:test';

import type { QueryExec } from './executor';
import { presentField } from './fund-detail';
import { parseFundListQuery } from './fund-query';
import {
  applyRankTriples,
  getDataStats,
  getFundDetail,
  getFundNav,
  listFunds,
  listFundSiblings,
  listFundTypes,
  returnFromNavPair,
} from './funds-service';

function exec(db: Database): QueryExec {
  return {
    async all<T>(sql: string, params: unknown[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async first<T>(sql: string, params: unknown[] = []) {
      return (db.prepare(sql).get(...params) as T | null) ?? null;
    },
  };
}

describe('listFunds / getFundDetail', () => {
  it('filters+sorts with page size 200 and maps empty schema fields', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        pinyin_abbr TEXT, pinyin_full TEXT,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_performance (
        fund_code TEXT PRIMARY KEY, return_1m REAL, return_3m REAL, return_6m REAL, return_1y REAL,
        return_2y REAL, return_3y REAL, return_5y REAL, return_ytd REAL, return_since_start REAL,
        rank_pct_1m REAL, rank_pct_3m REAL, rank_pct_6m REAL, rank_pct_1y REAL, rank_pct_2y REAL,
        rank_pct_3y REAL, rank_pct_5y REAL, pass_4433 INTEGER NOT NULL DEFAULT 0,
        rank_stats_json TEXT,
        data_date TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_nav (fund_code TEXT, nav_date TEXT, unit_nav REAL, acc_nav REAL, daily_return REAL);
      CREATE TABLE fund_trend_extra (
        fund_code TEXT PRIMARY KEY,
        asset_allocation_json TEXT,
        scale_history_json TEXT,
        holder_structure_json TEXT,
        ranking_trend_json TEXT,
        performance_5d_json TEXT,
        updated_at INTEGER
      );
    `);
    db.prepare(
      `INSERT INTO fund_basic_info (fund_code, fund_name, fund_type, pinyin_abbr, in_mvp_pool, created_at, updated_at)
       VALUES ('000001', '华夏成长混合', '混合型-灵活', 'HXCZHH', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_performance (fund_code, return_1y, pass_4433, updated_at) VALUES ('000001', 12.5, 0, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_trend_extra (fund_code, scale_history_json, updated_at)
       VALUES ('000001', '{"categories":["2026-06-30"],"series":[{"y":12.3,"mom":"1%"}]}', 1)`,
    ).run();

    const q = parseFundListQuery({
      q: '华夏',
      fundType: '混合型-灵活',
      sort: 'return_1y',
      dir: 'desc',
    });
    const list = await listFunds(exec(db), q);
    expect(list.total).toBe(1);
    expect(list.pageSize).toBe(200);
    expect(list.items[0]?.fund_code).toBe('000001');

    const detail = await getFundDetail(exec(db), '000001');
    const manager = detail?.fields.find((f) => f.key === 'fund_manager');
    expect(manager?.empty).toBe(true);
    expect(detail?.fields.find((f) => f.key === 'return_1y')?.empty).toBe(false);
    expect(detail?.fields.find((f) => f.key === 'fund_scale')?.value).toBe(12.3);
    expect(detail?.fields.find((f) => f.key === 'scale_date')?.value).toBe('2026-06-30');
    expect(detail?.extras.scale?.latest.value).toBe(12.3);
    expect(detail?.fields.find((f) => f.key === 'return_since_start')?.empty).toBe(true);
  });

  it('backfills since-inception from accumulated nav', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        pinyin_abbr TEXT, pinyin_full TEXT,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_performance (
        fund_code TEXT PRIMARY KEY, return_1m REAL, return_3m REAL, return_6m REAL, return_1y REAL,
        return_2y REAL, return_3y REAL, return_5y REAL, return_ytd REAL, return_since_start REAL,
        rank_pct_1m REAL, rank_pct_3m REAL, rank_pct_6m REAL, rank_pct_1y REAL, rank_pct_2y REAL,
        rank_pct_3y REAL, rank_pct_5y REAL, pass_4433 INTEGER NOT NULL DEFAULT 0,
        rank_stats_json TEXT,
        data_date TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_nav (fund_code TEXT, nav_date TEXT, unit_nav REAL, acc_nav REAL, daily_return REAL);
      CREATE TABLE fund_trend_extra (
        fund_code TEXT PRIMARY KEY,
        asset_allocation_json TEXT, scale_history_json TEXT, holder_structure_json TEXT,
        ranking_trend_json TEXT, performance_5d_json TEXT, updated_at INTEGER
      );
    `);
    db.prepare(
      `INSERT INTO fund_basic_info (fund_code, fund_name, fund_type, in_mvp_pool, created_at, updated_at)
       VALUES ('000001', '华夏成长混合', '混合型-灵活', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_performance (fund_code, return_1y, pass_4433, updated_at) VALUES ('000001', 44.06, 0, 1)`,
    ).run();
    db.prepare(
      'INSERT INTO fund_nav (fund_code, nav_date, unit_nav, acc_nav) VALUES (?, ?, ?, ?)',
    ).run('000001', '2001-12-18', 1, 1);
    db.prepare(
      'INSERT INTO fund_nav (fund_code, nav_date, unit_nav, acc_nav) VALUES (?, ?, ?, ?)',
    ).run('000001', '2024-08-18', 1.2, 2);
    db.prepare(
      'INSERT INTO fund_nav (fund_code, nav_date, unit_nav, acc_nav) VALUES (?, ?, ?, ?)',
    ).run('000001', '2026-08-18', 1.409, 3.982);

    const detail = await getFundDetail(exec(db), '000001');
    const since = detail?.fields.find((f) => f.key === 'return_since_start');
    expect(since?.empty).toBe(false);
    expect(Number(since?.value)).toBeCloseTo(298.2, 1);
    const twoYear = detail?.fields.find((f) => f.key === 'return_2y');
    expect(twoYear?.empty).toBe(true);
    expect(detail?.fields.find((f) => f.key === 'return_1y')?.value).toBe(44.06);
    expect(detail?.fields.find((f) => f.key === 'established_date')?.value).toBe('2001-12-18');
  });

  it('reads manager and fee from satellite tables, not basic_info stubs', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        pinyin_abbr TEXT, pinyin_full TEXT,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_performance (
        fund_code TEXT PRIMARY KEY, return_1m REAL, return_3m REAL, return_6m REAL, return_1y REAL,
        return_2y REAL, return_3y REAL, return_5y REAL, return_ytd REAL, return_since_start REAL,
        rank_pct_1m REAL, rank_pct_3m REAL, rank_pct_6m REAL, rank_pct_1y REAL, rank_pct_2y REAL,
        rank_pct_3y REAL, rank_pct_5y REAL, pass_4433 INTEGER NOT NULL DEFAULT 0,
        rank_stats_json TEXT, data_date TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_nav (fund_code TEXT, nav_date TEXT, unit_nav REAL, acc_nav REAL, daily_return REAL);
      CREATE TABLE fund_trend_extra (
        fund_code TEXT PRIMARY KEY, asset_allocation_json TEXT, scale_history_json TEXT,
        holder_structure_json TEXT, ranking_trend_json TEXT, performance_5d_json TEXT, updated_at INTEGER
      );
      CREATE TABLE fund_fees (
        fund_code TEXT PRIMARY KEY, mgmt_fee_pct REAL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_manager_link (
        fund_code TEXT, manager_id TEXT, start_date TEXT, end_date TEXT
      );
    `);
    db.prepare(
      `INSERT INTO fund_basic_info (fund_code, fund_name, fund_type, in_mvp_pool, created_at, updated_at)
       VALUES ('000001', '华夏成长混合', '混合型-灵活', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_performance (fund_code, return_1y, pass_4433, updated_at) VALUES ('000001', 12.5, 0, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_fees (fund_code, mgmt_fee_pct, updated_at) VALUES ('000001', 1.2, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_manager_link (fund_code, manager_id, start_date, end_date) VALUES ('000001', '郑晓辉', '2024-12-26', NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_manager_link (fund_code, manager_id, start_date, end_date) VALUES ('000001', '刘睿聪', '2024-12-26', NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_manager_link (fund_code, manager_id, start_date, end_date) VALUES ('000001', '阳琨', '2021-01-01', '2022-01-01')`,
    ).run();

    const detail = await getFundDetail(exec(db), '000001');
    expect(detail?.fields.find((f) => f.key === 'fee_rate')?.value).toBe(1.2);
    const manager = String(detail?.fields.find((f) => f.key === 'fund_manager')?.value ?? '');
    expect(manager.includes('郑晓辉')).toBe(true);
    expect(manager.includes('刘睿聪')).toBe(true);
    expect(manager.includes('阳琨')).toBe(false);
  });
});

describe('listFunds ranking capabilities', () => {
  it('hides risk and remaps sharpe when the table is missing', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        pinyin_abbr TEXT, pinyin_full TEXT,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_performance (
        fund_code TEXT PRIMARY KEY, return_1m REAL, return_3m REAL, return_6m REAL, return_1y REAL,
        pass_4433 INTEGER NOT NULL DEFAULT 0, rank_pct_1m REAL, rank_pct_3m REAL, rank_pct_6m REAL,
        rank_pct_1y REAL, data_date TEXT, updated_at INTEGER NOT NULL
      );
    `);
    db.prepare(
      `INSERT INTO fund_basic_info (fund_code, fund_name, fund_type, in_mvp_pool, created_at, updated_at)
       VALUES ('000001', '华夏成长混合', '混合型-灵活', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_performance (fund_code, return_1y, pass_4433, updated_at) VALUES ('000001', 12.5, 0, 1)`,
    ).run();
    const list = await listFunds(exec(db), parseFundListQuery({ sort: 'sharpe_1y' }));
    expect(list.capabilities.risk).toBe(false);
    expect(list.capabilities.riskDims.sharpe_1y).toBe(false);
    expect(list.sort).toBe('sharpe_1y');
    expect(list.total).toBe(0);
  });

  it('exposes risk when sharpe rows exist', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        pinyin_abbr TEXT, pinyin_full TEXT,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_performance (
        fund_code TEXT PRIMARY KEY, return_1m REAL, return_3m REAL, return_6m REAL, return_1y REAL,
        pass_4433 INTEGER NOT NULL DEFAULT 0, rank_pct_1m REAL, rank_pct_3m REAL, rank_pct_6m REAL,
        rank_pct_1y REAL, data_date TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_risk_metrics (
        fund_code TEXT PRIMARY KEY,
        sharpe_1y REAL, sharpe_3y REAL, sharpe_5y REAL,
        max_drawdown_1y REAL, max_drawdown_3y REAL, max_drawdown_5y REAL, max_drawdown_all REAL,
        volatility_1y REAL, volatility_3y REAL, volatility_5y REAL,
        calmar_1y REAL, calmar_3y REAL, sortino_1y REAL, sortino_3y REAL,
        nav_samples_1y INTEGER, nav_samples_3y INTEGER, nav_samples_5y INTEGER
      );
    `);
    db.prepare(
      `INSERT INTO fund_basic_info (fund_code, fund_name, fund_type, in_mvp_pool, created_at, updated_at)
       VALUES ('000001', '华夏成长混合', '混合型-灵活', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_performance (fund_code, return_1y, pass_4433, updated_at) VALUES ('000001', 12.5, 0, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO fund_risk_metrics (fund_code, sharpe_1y, max_drawdown_1y, volatility_1y, calmar_1y, nav_samples_1y)
       VALUES ('000001', 1.5, 12.3, 20.1, 2.2, 240)`,
    ).run();
    const list = await listFunds(
      exec(db),
      parseFundListQuery({
        sort: 'sharpe_1y',
        dir: 'desc',
        metricNotNull: '1',
        includeCaps: '1',
      }),
    );
    expect(list.capabilities.risk).toBe(true);
    expect(list.capabilities.riskDims.sharpe_1y).toBe(true);
    expect(list.sort).toBe('sharpe_1y');
    expect(list.items[0]?.sharpe_1y).toBe(1.5);
    expect(list.total).toBe(1);
  });
});

describe('listFundSiblings', () => {
  it('returns other funds that share a group key', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_select_metrics (
        fund_code TEXT PRIMARY KEY, share_class TEXT, share_group_key TEXT,
        all_in_fee_pct REAL, sales_fee_known INTEGER
      );
    `);
    db.exec(`INSERT INTO fund_basic_info VALUES ('000001','测试A','混合型-偏股',1,1,1)`);
    db.exec(`INSERT INTO fund_basic_info VALUES ('000002','测试C','混合型-偏股',1,1,1)`);
    db.exec(`INSERT INTO fund_select_metrics VALUES ('000001','A','测试',1.2,1)`);
    db.exec(`INSERT INTO fund_select_metrics VALUES ('000002','C','测试',0.8,1)`);
    const items = await listFundSiblings(exec(db), '000001');
    expect(items).toHaveLength(1);
    expect(items[0]?.fund_code).toBe('000002');
    expect(items[0]?.share_class).toBe('C');
    expect(await listFundSiblings(exec(db), '999999')).toEqual([]);
  });
});

describe('getDataStats', () => {
  it('counts core tables and optional satellites', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_performance (
        fund_code TEXT PRIMARY KEY, pass_4433 INTEGER NOT NULL DEFAULT 0, data_date TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_nav (fund_code TEXT, nav_date TEXT, unit_nav REAL);
      CREATE TABLE fetch_log (id INTEGER PRIMARY KEY, status TEXT, created_at INTEGER);
      CREATE TABLE fund_fees (fund_code TEXT PRIMARY KEY);
    `);
    db.exec(`INSERT INTO fund_basic_info VALUES ('000001','A','混合型-灵活',1,1,1)`);
    db.exec(`INSERT INTO fund_basic_info VALUES ('000002','B','股票型',0,1,1)`);
    db.exec(`INSERT INTO fund_performance VALUES ('000001',1,'2026-08-18',1)`);
    db.exec(`INSERT INTO fund_nav VALUES ('000001','2020-01-01',1)`);
    db.exec(`INSERT INTO fund_nav VALUES ('000001','2026-08-20',1.2)`);
    db.exec(`INSERT INTO fetch_log VALUES (1,'success',10)`);
    db.exec(`INSERT INTO fetch_log VALUES (2,'error',11)`);
    db.exec(`INSERT INTO fund_fees VALUES ('000001')`);
    const stats = await getDataStats(exec(db));
    expect(stats.counts.fund_basic_info).toBe(2);
    expect(stats.counts.fund_fees).toBe(1);
    expect(stats.counts.fund_risk_metrics).toBeUndefined();
    expect(stats.flags.mvp).toBe(1);
    expect(stats.flags.pass4433).toBe(1);
    expect(stats.navSpan).toEqual({ min: '2020-01-01', max: '2026-08-20' });
    expect(stats.fetchStatus).toHaveLength(2);
    expect(new Set(stats.fetchStatus.map((row) => row.status))).toEqual(
      new Set(['error', 'success']),
    );
  });
});

describe('applyRankTriples', () => {
  it('replaces percentile fields with rank / peers / percent', () => {
    const fields = [
      presentField('rank_pct_1y', '近1年同类排名', '排名', 9.52),
      presentField('pass_4433', '4433', '排名', 0),
    ];
    const out = applyRankTriples(fields, {
      rank_pct_1y: { rank: 83, n: 872, pct: 9.518 },
    });
    expect(out[0]?.value).toBe('83 / 872 / 9.52%');
    expect(out[1]?.value).toBe(0);
  });
});

describe('returnFromNavPair', () => {
  it('prefers accumulated nav and rejects a zero base', () => {
    expect(
      returnFromNavPair({
        first_acc: 1,
        first_unit: 1,
        last_acc: 3.982,
        last_unit: 1.409,
      }),
    ).toBeCloseTo(298.2, 1);
    expect(
      returnFromNavPair({
        first_acc: null,
        first_unit: 0,
        last_acc: null,
        last_unit: 1.2,
      }),
    ).toBeNull();
  });
});

describe('getFundNav', () => {
  it('returns the newest nav points in ascending date order', async () => {
    const db = new Database(':memory:');
    db.exec(
      'CREATE TABLE fund_nav (fund_code TEXT, nav_date TEXT, unit_nav REAL, acc_nav REAL, daily_return REAL)',
    );
    const insert = db.prepare(
      'INSERT INTO fund_nav (fund_code, nav_date, unit_nav, acc_nav, daily_return) VALUES (?, ?, ?, NULL, NULL)',
    );
    insert.run('000001', '2001-01-01', 1);
    insert.run('000001', '2026-08-17', 2);
    insert.run('000001', '2026-08-18', 3);

    const rows = await getFundNav(exec(db), '000001', 2);
    expect(rows.map((r) => r.nav_date)).toEqual(['2026-08-17', '2026-08-18']);
    expect(await getFundNav(exec(db), '000001', Number.POSITIVE_INFINITY)).toHaveLength(3);
    expect(await getFundNav(exec(db), '000001', 0.5)).toHaveLength(3);
    const windowed = await getFundNav(exec(db), '000001', { from: '2026-01-01' });
    expect(windowed.map((r) => r.nav_date)).toEqual(['2026-08-17', '2026-08-18']);
  });

  it('falls back to money yield when unit nav is missing', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_nav (fund_code TEXT, nav_date TEXT, unit_nav REAL, acc_nav REAL, daily_return REAL);
      CREATE TABLE fund_money_yield (
        fund_code TEXT, nav_date TEXT, million_income REAL, seven_day_yield REAL
      );
    `);
    db.prepare(
      'INSERT INTO fund_money_yield (fund_code, nav_date, million_income, seven_day_yield) VALUES (?, ?, ?, ?)',
    ).run('000198', '2026-08-18', 0.221, 0.816);
    const rows = await getFundNav(exec(db), '000198', 10);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.million_income).toBe(0.221);
    expect(rows[0]?.seven_day_yield).toBe(0.816);
    expect(rows[0]?.unit_nav).toBeNull();

    const ranged = await getFundNav(exec(db), '000198', { from: '2026-08-01' });
    expect(ranged).toHaveLength(1);
    expect(ranged[0]?.nav_date).toBe('2026-08-18');
  });

  it('lists fund types and handles mixed share-letter queries + select caps', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE fund_basic_info (
        fund_code TEXT PRIMARY KEY, fund_name TEXT NOT NULL, fund_type TEXT NOT NULL,
        pinyin_abbr TEXT, pinyin_full TEXT,
        in_mvp_pool INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_performance (
        fund_code TEXT PRIMARY KEY, return_1m REAL, return_3m REAL, return_6m REAL, return_1y REAL,
        pass_4433 INTEGER NOT NULL DEFAULT 0, rank_pct_1m REAL, rank_pct_3m REAL, rank_pct_6m REAL,
        rank_pct_1y REAL, data_date TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE fund_fees (
        fund_code TEXT PRIMARY KEY, mgmt_fee_pct REAL, custodian_fee_pct REAL,
        sales_service_fee_pct REAL, updated_at INTEGER
      );
      CREATE TABLE fund_nav (fund_code TEXT, nav_date TEXT, unit_nav REAL);
      CREATE TABLE fund_money_yield (
        fund_code TEXT, nav_date TEXT, million_income REAL, seven_day_yield REAL
      );
      CREATE TABLE fund_select_metrics (
        fund_code TEXT PRIMARY KEY, share_class TEXT, share_group_key TEXT,
        recovery_days_1y REAL, recovery_status_1y TEXT, all_in_fee_pct REAL,
        sales_fee_known INTEGER, select_score REAL
      );
    `);
    db.exec(`
      INSERT INTO fund_basic_info VALUES ('000001', '华夏成长A', '混合型-灵活', 'HXCZ', 'HUAXIA', 1, 1, 1);
      INSERT INTO fund_basic_info VALUES ('000002', '华夏成长C', '混合型-灵活', 'HXCZ', 'HUAXIA', 1, 1, 1);
      INSERT INTO fund_performance (fund_code, return_1y, pass_4433, updated_at) VALUES ('000001', 10, 0, 1);
      INSERT INTO fund_performance (fund_code, return_1y, pass_4433, updated_at) VALUES ('000002', 9, 0, 1);
      INSERT INTO fund_fees VALUES ('000001', 1.2, 0.2, 0, 1);
      INSERT INTO fund_money_yield VALUES ('000099', '2026-08-18', 0.2, 1.5);
      INSERT INTO fund_select_metrics VALUES ('000001', 'A', '华夏成长', 10, 'recovered', NULL, 1, 80);
      INSERT INTO fund_select_metrics VALUES ('000002', 'C', '华夏成长', NULL, 'open', NULL, 1, 70);
    `);

    expect(await listFundTypes(exec(db))).toEqual([{ fund_type: '混合型-灵活', n: 2 }]);
    const mixedWithSelect = await listFunds(
      exec(db),
      parseFundListQuery({ q: '华夏 A', includeCaps: '1' }),
    );
    expect(mixedWithSelect.items[0]?.fund_code).toBe('000001');
    expect(mixedWithSelect.capabilities.selectDims.recovery_days_1y).toBe(true);
    expect(mixedWithSelect.capabilities.selectDims.seven_day_yield).toBe(true);
    expect(mixedWithSelect.capabilities.selectDims.all_in_fee_pct).toBe(true);

    // Fallback to fund_basic_info share-class parsing when fund_select_metrics is absent
    db.exec('DROP TABLE fund_select_metrics');
    const mixedFallback = await listFunds(exec(db), parseFundListQuery({ q: '华夏 C' }));
    expect(mixedFallback.items[0]?.fund_code).toBe('000002');
    const bareStats = await getDataStats(exec(db));
    expect(bareStats.counts.fund_basic_info).toBe(2);
    expect(bareStats.fetchStatus).toEqual([]);
  });
});
