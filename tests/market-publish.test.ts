import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';

import { type MarketCollection, publishMarketCollection } from '../src/db/market-publish.ts';
import { initMarketSchema, updateMarketSourceStatus } from '../src/db/market-repo.ts';
import { initSchema } from '../src/db/repo.ts';
import { chinaInstrument } from '../src/utils/market-watchlist.ts';

const databases: Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});
function database(): Database {
  const db = new Database(':memory:');
  databases.push(db);
  initSchema(db);
  initMarketSchema(db);
  return db;
}
function collection(batchId: string, price = 10): MarketCollection {
  return {
    sourceKey: 'fuyao',
    batchId,
    mode: 'live',
    startedAt: 100,
    collectedAt: 200,
    tradeDate: '2026-09-04',
    expectedItems: 1,
    actualItems: 1,
    instruments: [chinaInstrument('index', '000300.SH', '沪深300')],
    quotes: [
      {
        instrumentId: 'index:000300.SH',
        source: 'fuyao',
        tradeDate: '2026-09-04',
        price,
        collectedAt: 200,
      },
    ],
    bars: [],
    observations: [],
    breadth: {
      tradeDate: '2026-09-04',
      scope: 'SH_SZ_A',
      upCount: 1,
      downCount: 0,
      flatCount: 0,
      totalValidCount: 1,
      totalCatalogCount: 1,
      collectedAt: 200,
    },
  };
}

describe('atomic market publication', () => {
  test('explicit warned missing items publish valid peers without weakening completeness checks', () => {
    const db = database();
    const partial = collection('partial');
    partial.expectedItems = 2;
    partial.missingItems = 1;
    partial.warnings = ['Missing watchlist price: 399001.SZ'];
    publishMarketCollection(db, partial);
    expect(db.query('SELECT COUNT(*) AS n FROM market_quote_latest').get()).toEqual({ n: 1 });
    for (const missingItems of [-1, 0.5, 2]) {
      expect(() => publishMarketCollection(db, { ...partial, missingItems })).toThrow('Incomplete');
    }
    expect(() => publishMarketCollection(db, { ...partial, warnings: [] })).toThrow('Incomplete');
  });

  test('rolls back metadata, quotes, breadth and status when a late publication step fails', () => {
    const db = database();
    publishMarketCollection(db, collection('good'));
    const next = collection('broken', 20);
    next.instruments = next.instruments.map((i) => ({ ...i, name: 'changed name' }));
    if (!next.breadth) throw new Error('Missing fixture breadth');
    next.breadth.upCount = 0;
    next.breadth.downCount = 1;
    // Failure after the writes to metadata, quotes and breadth exercises the outer transaction.
    db.exec(
      "CREATE TRIGGER reject_bad_batch BEFORE INSERT ON market_collection_batch WHEN NEW.batch_id = 'broken' BEGIN SELECT RAISE(ABORT, 'injected publication failure'); END",
    );
    expect(() => publishMarketCollection(db, next)).toThrow('injected publication failure');
    expect(db.query('SELECT name FROM market_instrument').get()).toEqual({ name: '沪深300' });
    expect(db.query('SELECT price, batch_id FROM market_quote_latest').get()).toEqual({
      price: 10,
      batch_id: 'good',
    });
    expect(db.query('SELECT up_count, batch_id FROM market_breadth').get()).toEqual({
      up_count: 1,
      batch_id: 'good',
    });
    expect(db.query('SELECT batch_id, last_status_code FROM market_source_status').get()).toEqual({
      batch_id: 'good',
      last_status_code: 200,
    });
    expect(db.query('SELECT COUNT(*) AS n FROM market_collection_batch').get()).toEqual({ n: 1 });
  });

  test('rejects incomplete counts, duplicate quotes, invalid OHLC and invalid observation dates', () => {
    const db = database();
    publishMarketCollection(db, collection('good'));
    const incomplete = collection('incomplete');
    incomplete.actualItems = 0;
    expect(() => publishMarketCollection(db, incomplete)).toThrow('Incomplete');
    const duplicate = collection('duplicate');
    duplicate.quotes = [...duplicate.quotes, ...duplicate.quotes];
    expect(() => publishMarketCollection(db, duplicate)).toThrow('Duplicate');
    const badBar = collection('bad-bar');
    badBar.bars = [
      {
        instrumentId: 'index:000300.SH',
        source: 'fuyao',
        tradeDate: '2026-09-04',
        open: 10,
        high: 9,
        low: 8,
        close: 10,
      },
    ];
    expect(() => publishMarketCollection(db, badBar)).toThrow('Invalid market daily bar');
    const badDate = collection('bad-date');
    badDate.observations = [
      {
        instrumentId: 'index:000300.SH',
        source: 'fuyao',
        observationDate: '2026-02-30',
        value: 5,
        collectedAt: 200,
      },
    ];
    expect(() => publishMarketCollection(db, badDate)).toThrow('Invalid market observation');
    expect(db.query('SELECT batch_id FROM market_quote_latest').get()).toEqual({
      batch_id: 'good',
    });
  });

  test('a failed attempt retains the last good batch and its success date', () => {
    const db = database();
    publishMarketCollection(db, collection('good'));
    updateMarketSourceStatus(db, {
      sourceKey: 'fuyao',
      lastStatusCode: 503,
      lastErrorMessage: 'upstream unavailable',
      startedAt: 300,
    });
    expect(
      db
        .query(
          'SELECT batch_id, last_success_at, last_trade_date, last_status_code FROM market_source_status',
        )
        .get(),
    ).toEqual({
      batch_id: 'good',
      last_success_at: 200,
      last_trade_date: '2026-09-04',
      last_status_code: 503,
    });
    expect(db.query('SELECT price FROM market_quote_latest').get()).toEqual({ price: 10 });
  });

  test('publishes aliases, relations, members, ETF profiles, holdings, and replacement flags atomically', () => {
    const db = database();
    const first = collection('batch-1');
    first.instruments = [
      chinaInstrument('etf', '510300.SH', '沪深300ETF'),
      chinaInstrument('index', '000300.SH', '沪深300'),
    ];
    first.quotes = [
      {
        instrumentId: 'etf:510300.SH',
        source: 'fuyao',
        tradeDate: '2026-09-04',
        price: 4.1,
        collectedAt: 200,
      },
    ];
    first.aliases = [
      { instrumentId: 'etf:510300.SH', symbol: '510300.SH', fundCode: '510300', notes: 'verified' },
    ];
    first.relations = [
      {
        sourceId: 'industry:881121.TI',
        targetId: 'etf:510300.SH',
        relationType: 'theme_associated',
        confidence: 'verified',
      },
    ];
    first.members = [
      {
        indexId: 'index:000300.SH',
        items: [
          {
            indexId: 'index:000300.SH',
            stockCode: '600519.SH',
            stockName: '贵州茅台',
            weight: 5,
            rankOrder: 1,
          },
        ],
      },
    ];
    first.profiles = [
      {
        instrumentId: 'etf:510300.SH',
        establishedDate: '2012-05-04',
        fundScale: 1000,
        fundManager: '柳军',
        managementCompany: '华泰柏瑞',
        source: 'fuyao',
        collectedAt: 200,
        rawJson: '{}',
      },
    ];
    first.holdings = [
      {
        instrumentId: 'etf:510300.SH',
        reportDate: '2026-06-30',
        stockCode: '600519.SH',
        stockName: '贵州茅台',
        assetType: 'stock',
        holdPct: 5,
        holdShares: 10,
        holdValueWan: 100,
        publishedAt: '2026-07-20',
        source: 'fuyao',
        collectedAt: 200,
      },
    ];
    first.replaceWatchlist = true;
    first.replaceShfeContracts = true;
    publishMarketCollection(db, first);

    expect(db.query('SELECT COUNT(*) AS n FROM market_etf_profile').get()).toEqual({ n: 1 });
    expect(db.query('SELECT COUNT(*) AS n FROM market_etf_holding').get()).toEqual({ n: 1 });
    expect(db.query('SELECT COUNT(*) AS n FROM market_index_member').get()).toEqual({ n: 1 });

    // Re-publishing holdings for the same period replaces previous rows rather than appending duplicates.
    const second = collection('batch-2');
    second.instruments = [chinaInstrument('etf', '510300.SH', '沪深300ETF')];
    second.quotes = [
      {
        instrumentId: 'etf:510300.SH',
        source: 'fuyao',
        tradeDate: '2026-09-04',
        price: 4.2,
        collectedAt: 300,
      },
    ];
    second.holdings = [
      {
        instrumentId: 'etf:510300.SH',
        reportDate: '2026-06-30',
        stockCode: '300750.SZ',
        stockName: '宁德时代',
        assetType: 'stock',
        holdPct: 4,
        holdShares: 8,
        holdValueWan: 80,
        publishedAt: '2026-07-20',
        source: 'fuyao',
        collectedAt: 300,
      },
    ];
    second.replaceWatchlist = true;
    publishMarketCollection(db, second);

    expect(db.query('SELECT stock_code FROM market_etf_holding').all()).toEqual([
      { stock_code: '300750.SZ' },
    ]);
    expect(db.query('SELECT COUNT(*) AS n FROM market_instrument_relation').get()).toEqual({
      n: 0,
    });
  });
});
