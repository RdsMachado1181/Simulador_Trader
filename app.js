const B3_CONFIG = {
    initialBalance: 1000.00,
    b3FeeRate: 0.00025,
    brokerageFixed: 0.00,
    intradayMarginReq: 0.05,
    maintenanceMargin: 0.025,
    maxNotionalLimit: 100000.00,
    maxSharesPerOrder: 10000,
    deskLiquidationFee: 25.00,
    candlesPerSession: 415,
    secondsPerCandle: 60
};

const state = {
    ticker: 'PETR4',
    timeframeMinutes: 1,
    baseDataset: null,
    historicalBars: [],
    currentBarIndex: 0,
    currentSecond: 0,
    isPlaying: false,
    speedMs: 1000,
    timerId: null,
    currency: { symbol: 'R$', name: 'Real' },

    renderedCandles: [],
    activeCandle: null,
    currentPrice: 0,
    bidPrice: 0,
    askPrice: 0,
    spread: 0.01,

    balance: B3_CONFIG.initialBalance,
    realizedPnl: 0,
    position: {
        qty: 0,
        avgPrice: 0
    },
    tradeHistory: [],

    drawingMode: null,
    horizontalLines: [],
    hoveredLineIndex: -1,
    draggingLineIndex: -1,
    visibleSlots: 30,
    verticalScale: 1.0,
    panOffset: 0,
    pricePanOffset: 0,
    isDraggingChart: false,
    dragStartX: 0,
    dragStartY: 0,
    dragStartPan: 0,
    dragStartPricePan: 0,
    mouseX: null,
    mouseY: null,
    chartBounds: null
};

let loadedDatasetsByTicker = {};

function escapeHTML(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function getLocalTodayISO() {
    const now = new Date();
    return now.getFullYear() + '-' +
        String(now.getMonth() + 1).padStart(2, '0') + '-' +
        String(now.getDate()).padStart(2, '0');
}

function getBrazilianCurrencyByDate(dateStr) {
    const clean = String(dateStr || '').replace(/[^0-9]/g, '');
    if (clean.length < 8) return { symbol: 'R$', name: 'Real' };
    const ymd = parseInt(clean.substring(0, 8), 10);

    if (ymd < 19860228) return { symbol: 'Cr$', name: 'Cruzeiro Antigo' };
    if (ymd < 19890116) return { symbol: 'Cz$', name: 'Cruzado' };
    if (ymd < 19900316) return { symbol: 'NCz$', name: 'Cruzado Novo' };
    if (ymd < 19930801) return { symbol: 'Cr$', name: 'Cruzeiro' };
    if (ymd < 19940701) return { symbol: 'CR$', name: 'Cruzeiro Real' };
    return { symbol: 'R$', name: 'Real' };
}

function formatMoney(val) {
    const sym = state.currency.symbol;
    const absVal = Math.abs(val).toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    const sign = val < 0 ? '-' : '';
    return sign + sym + ' ' + absVal;
}

function formatCompactVolume(vol) {
    if (!vol || vol <= 0) return '0';
    if (vol >= 1e9) return (vol / 1e9).toFixed(2).replace('.', ',') + 'B';
    if (vol >= 1e6) return (vol / 1e6).toFixed(2).replace('.', ',') + 'M';
    if (vol >= 1e3) return (vol / 1e3).toFixed(1).replace('.', ',') + 'K';
    return Math.round(vol).toLocaleString('pt-BR');
}

function extractDayKey(dateStr) {
    if (!dateStr) return '';
    const part = String(dateStr).trim().split(' ')[0];
    const clean = part.replace(/[^0-9]/g, '');
    return clean.length >= 8 ? clean.substring(0, 8) : part;
}

function formatDateBR(dateStr) {
    const parts = String(dateStr || '').trim().split(' ');
    const cleanDate = parts[0].replace(/[^0-9]/g, '');
    let formattedDate = parts[0];

    if (cleanDate.length === 8) {
        formattedDate = cleanDate.substring(6, 8) + '/' + cleanDate.substring(4, 6) + '/' + cleanDate.substring(0, 4);
    }
    return parts[1] ? (formattedDate + ' ' + parts[1]) : formattedDate;
}

function calculateBookSlippagePerShare(qty) {
    if (qty <= 500) return 0.00;
    if (qty <= 2000) return 0.01;
    if (qty <= 5000) return 0.02;
    return 0.04;
}

function aggregateBarsByTimeframe(bars, tfMinutes) {
    if (!bars || bars.length === 0 || tfMinutes <= 1) return bars;

    const aggregated = [];
    for (let i = 0; i < bars.length; i += tfMinutes) {
        const chunk = bars.slice(i, i + tfMinutes);
        if (chunk.length === 0) continue;

        const open = chunk[0].open;
        const close = chunk[chunk.length - 1].close;
        let high = -Infinity;
        let low = Infinity;
        let volume = 0;

        chunk.forEach(function(b) {
            if (b.high > high) high = b.high;
            if (b.low < low) low = b.low;
            volume += (b.volume || 0);
        });

        aggregated.push({
            date: chunk[0].date,
            open: open,
            high: high,
            low: low,
            close: close,
            volume: volume
        });
    }
    return aggregated;
}

function setTimeframe(tfMinutes) {
    if (state.timeframeMinutes === tfMinutes) return;
    state.timeframeMinutes = tfMinutes;
    B3_CONFIG.secondsPerCandle = tfMinutes * 60;

    document.querySelectorAll('.tf-btn').forEach(function(btn) {
        btn.classList.toggle('active', parseInt(btn.dataset.tf, 10) === tfMinutes);
    });

    const subEl = document.getElementById('uiTopSubtitle');
    if (subEl) {
        subEl.textContent = 'Modo Realista B3 | Tempo Gráfico: ' + tfMinutes + 'm (' + B3_CONFIG.secondsPerCandle + 's)';
    }
    const timerLabelEl = document.getElementById('uiTimerLabel');
    if (timerLabelEl) {
        timerLabelEl.textContent = 'Tempo do Candle (' + B3_CONFIG.secondsPerCandle + 's)';
    }

    if (state.baseDataset) {
        const firstDate = state.baseDataset.bars[0] ? String(state.baseDataset.bars[0].date) : '';
        const hasTime = firstDate.indexOf(':') !== -1;
        loadDataset(state.baseDataset, true);
        if (tfMinutes > 1 && !hasTime) {
            showToast('Aviso: Este arquivo não possui horário (barras diárias). O modo ' + tfMinutes + 'm agrupou ' + tfMinutes + ' dias por candle.');
        } else {
            showToast('Tempo gráfico alterado para ' + tfMinutes + 'm (' + B3_CONFIG.secondsPerCandle + 's por candle).');
        }
    }
}

function populateTickerDropdown(tickersMap) {
    loadedDatasetsByTicker = tickersMap;
    const select = document.getElementById('presetSelect');

    Array.from(select.querySelectorAll('option[data-uploaded="true"]')).forEach(function(opt) {
        opt.remove();
    });

    const tickers = Object.keys(tickersMap).sort();
    tickers.forEach(function(tk) {
        const opt = document.createElement('option');
        opt.value = 'UPLOADED_' + tk;
        opt.textContent = '📂 ' + tk + ' (' + tickersMap[tk].bars.length + ' candles)';
        opt.dataset.uploaded = 'true';
        select.prepend(opt);
    });

    if (tickers.length > 0) {
        select.value = 'UPLOADED_' + tickers[0];
        loadDataset(tickersMap[tickers[0]]);
        showToast(tickers.length + ' ação(ões) carregada(s)! Escolha o ativo no menu superior.');
    }
}

function parseCotahistB3(content) {
    const lines = content.split('\n');
    const datasets = {};

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].replace(/\r/g, '');
        if (line.indexOf('01') === 0 && line.length >= 121) {
            const bdi = line.substring(10, 12).trim();
            if (bdi !== '02' && bdi !== '96') continue;

            const date = line.substring(2, 10).trim();
            const ticker = line.substring(12, 24).trim();
            const open = parseInt(line.substring(56, 69), 10) / 100;
            const high = parseInt(line.substring(69, 82), 10) / 100;
            const low = parseInt(line.substring(82, 95), 10) / 100;
            const close = parseInt(line.substring(108, 121), 10) / 100;
            const volume = parseInt(line.substring(170, 188), 10) / 100 || 0;

            if (!datasets[ticker]) datasets[ticker] = { ticker: ticker, bars: [] };
            datasets[ticker].bars.push({ date: date, open: open, high: high, low: low, close: close, volume: volume });
        }
    }

    Object.values(datasets).forEach(function(ds) {
        ds.bars.sort(function(a, b) { return a.date.localeCompare(b.date); });
    });
    return Object.keys(datasets).length > 0 ? datasets : null;
}

function parseNumericValue(val) {
    if (typeof val === 'number') return val;
    if (val === null || val === undefined) return NaN;
    let str = String(val).trim().replace(/[R$\s]/g, '');
    if (str.indexOf(',') !== -1 && str.indexOf('.') !== -1) {
        str = str.replace(/\./g, '').replace(',', '.');
    } else if (str.indexOf(',') !== -1) {
        str = str.replace(',', '.');
    }
    return parseFloat(str);
}

function parseRowsToDatasets(rows, defaultTicker) {
    if (!rows || rows.length < 2) return null;
    const datasets = {};

    let headerRowIdx = -1;
    let idxTicker = -1, idxDate = -1, idxOpen = -1, idxHigh = -1, idxLow = -1, idxClose = -1, idxVol = -1;

    const openNames = ['open', 'abertura', 'abre', 'preabe', 'preço abertura', 'preco abertura'];
    const closeNames = ['close', 'fechamento', 'fecha', 'ultimo', 'último', 'preult', 'preço fechamento', 'preco fechamento', 'preco', 'preço'];
    const tickerNames = ['ticker', 'ativo', 'acao', 'ação', 'empresa', 'papel', 'symbol', 'codneg', 'código', 'codigo'];
    const dateNames = ['data', 'date', 'datetime', 'data hora', 'data/hora', 'time', 'hora', 'pregão', 'pregao'];
    const highNames = ['high', 'max', 'máxima', 'maxima', 'premax', 'máx', 'max.'];
    const lowNames = ['low', 'min', 'mínima', 'minima', 'premin', 'mín', 'min.'];
    const volNames = [
        'volume', 'vol', 'voltot', 'volume financeiro', 'vol financeiro',
        'vol. financeiro', 'financeiro', 'negociado', 'quantidade', 'qtd'
    ];

    for (let r = 0; r < Math.min(10, rows.length); r++) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;
        const lower = row.map(function(h) { return String(h || '').trim().toLowerCase(); });

        const o = lower.findIndex(function(h) { return openNames.indexOf(h) !== -1; });
        const c = lower.findIndex(function(h) { return closeNames.indexOf(h) !== -1; });

        if (o !== -1 && c !== -1) {
            headerRowIdx = r;
            idxTicker = lower.findIndex(function(h) { return tickerNames.indexOf(h) !== -1; });
            idxDate = lower.findIndex(function(h) { return dateNames.indexOf(h) !== -1; });
            idxOpen = o;
            idxHigh = lower.findIndex(function(h) { return highNames.indexOf(h) !== -1; });
            idxLow = lower.findIndex(function(h) { return lowNames.indexOf(h) !== -1; });
            idxClose = c;
            idxVol = lower.findIndex(function(h) { return volNames.indexOf(h) !== -1; });
            break;
        }
    }

    const hasHeader = headerRowIdx !== -1;
    const startRow = hasHeader ? headerRowIdx + 1 : 0;

    for (let i = startRow; i < rows.length; i++) {
        const cols = rows[i];
        if (!cols || cols.length < 4) continue;

        let ticker, date, open, high, low, close, volume;

        if (hasHeader) {
            ticker = (idxTicker !== -1 && cols[idxTicker])
                ? String(cols[idxTicker]).trim().toUpperCase()
                : defaultTicker;
            date = idxDate !== -1 ? String(cols[idxDate] || '').trim() : String(i);
            open = parseNumericValue(cols[idxOpen]);
            close = parseNumericValue(cols[idxClose]);
            high = idxHigh !== -1 ? parseNumericValue(cols[idxHigh]) : Math.max(open, close);
            low = idxLow !== -1 ? parseNumericValue(cols[idxLow]) : Math.min(open, close);
            volume = (idxVol !== -1 && cols[idxVol] !== undefined) ? parseNumericValue(cols[idxVol]) : 100000;
        } else {
            const col0 = String(cols[0] || '').trim();
            const isCol0Ticker = /^[A-Za-z]{4}[0-9]{1,2}[A-Za-z]?$/.test(col0);

            if (isCol0Ticker && cols.length >= 6) {
                ticker = col0.toUpperCase();
                date = String(cols[1] || '').trim();
                open = parseNumericValue(cols[2]);
                high = parseNumericValue(cols[3]);
                low = parseNumericValue(cols[4]);
                close = parseNumericValue(cols[5]);
                volume = cols[6] !== undefined ? parseNumericValue(cols[6]) : 100000;
            } else {
                ticker = defaultTicker;
                date = col0;
                open = parseNumericValue(cols[1]);
                high = parseNumericValue(cols[2]);
                low = parseNumericValue(cols[3]);
                close = parseNumericValue(cols[4]);
                volume = cols[5] !== undefined ? parseNumericValue(cols[5]) : 100000;
            }
        }

        if (!isNaN(open) && !isNaN(close) && ticker) {
            if (isNaN(high)) high = Math.max(open, close);
            if (isNaN(low)) low = Math.min(open, close);
            if (isNaN(volume)) volume = 100000;

            if (!datasets[ticker]) datasets[ticker] = { ticker: ticker, bars: [] };
            datasets[ticker].bars.push({ date: date, open: open, high: high, low: low, close: close, volume: volume });
        }
    }

    return Object.keys(datasets).length > 0 ? datasets : null;
}

function generatePresetData(presetKey) {
    const configs = {
        'PETR4_2024': { ticker: 'PETR4', startPrice: 36.50, drift: 0.00001, volM1: 0.0014, startDate: '20261204' },
        'VALE3_2020': { ticker: 'VALE3', startPrice: 58.20, drift: -0.00001, volM1: 0.0018, startDate: '20261204' },
        'BOVA11_VOL': { ticker: 'BOVA11', startPrice: 128.00, drift: 0.000005, volM1: 0.0011, startDate: '20261204' },
        'MGLU3_BEAR': { ticker: 'MGLU3', startPrice: 9.80, drift: -0.00002, volM1: 0.0025, startDate: '20261204' }
    };

    const cfg = configs[presetKey] || configs['PETR4_2024'];
    const bars = [];
    let price = cfg.startPrice;

    let hour = 10;
    let minute = 0;

    for (let i = 0; i < B3_CONFIG.candlesPerSession; i++) {
        const u1 = Math.random() || 0.0001;
        const u2 = Math.random();
        const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);

        const isHighVolWindow = (i < 45 || i > 375);
        const currentVol = cfg.volM1 * (isHighVolWindow ? 1.6 : 1.0);

        const ret = cfg.drift + currentVol * z;
        const open = Number(price.toFixed(2));
        const close = Number(Math.max(0.50, open * (1 + ret)).toFixed(2));
        const wickUp = Math.abs(z) * currentVol * 0.55 * open;
        const wickDown = Math.abs(Math.sin(i * 1.7)) * currentVol * 0.55 * open;
        const high = Number((Math.max(open, close) + wickUp).toFixed(2));
        const low = Number(Math.max(0.10, Math.min(open, close) - wickDown).toFixed(2));

        const timeLabel = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
        bars.push({
            date: cfg.startDate + ' ' + timeLabel,
            open: open,
            high: high,
            low: low,
            close: close,
            volume: Math.floor(80000 + Math.random() * 250000) * open
        });

        price = close;
        minute++;
        if (minute >= 60) {
            minute = 0;
            hour++;
        }
    }

    return { ticker: cfg.ticker, bars: bars };
}

function loadDataset(dataset, keepLines) {
    pauseSimulation();
    const capEl = document.getElementById('capitalSelect');
    const selectedCap = capEl ? (parseFloat(capEl.value) || 1000.00) : B3_CONFIG.initialBalance;
    B3_CONFIG.initialBalance = selectedCap;
    B3_CONFIG.secondsPerCandle = state.timeframeMinutes * 60;

    state.baseDataset = dataset;
    state.ticker = dataset.ticker;
    state.historicalBars = aggregateBarsByTimeframe(dataset.bars, state.timeframeMinutes);
    state.currentBarIndex = 0;
    state.currentSecond = 0;
    state.renderedCandles = [];
    state.balance = B3_CONFIG.initialBalance;
    state.realizedPnl = 0;
    state.position = { qty: 0, avgPrice: 0 };
    state.tradeHistory = [];
    state.panOffset = 0;
    state.pricePanOffset = 0;
    state.visibleSlots = 30;
    state.verticalScale = 1.0;

    if (!keepLines) {
        state.horizontalLines = [];
    }

    initActiveCandle();
    updateCurrencyFromCurrentBar();
    updateUI();
    drawChart();
    showToast('Pregão ' + state.ticker + ' (' + state.timeframeMinutes + 'm) iniciado | Banca: ' + formatMoney(B3_CONFIG.initialBalance));
}

function initActiveCandle() {
    if (state.currentBarIndex >= state.historicalBars.length) {
        pauseSimulation();
        if (state.position.qty !== 0) {
            const eodSlippage = Number((state.currentPrice * 0.001).toFixed(2));
            closePosition('ZERAGEM FIM SESSÃO', eodSlippage, B3_CONFIG.deskLiquidationFee);
            showToast('⏰ FIM DA SESSÃO: Mesa zerou sua posição final (+taxa R$ 25,00).', 'error');
        } else {
            showToast('⏰ Sessão encerrada! Exporte seu Relatório Excel (%).');
        }
        state.activeCandle = null;
        return;
    }

    const target = state.historicalBars[state.currentBarIndex];
    state.currentSecond = 0;

    const highFirst = Math.random() < 0.5;
    const firstTurn = 0.20 + Math.random() * 0.25;
    const secondTurn = 0.55 + Math.random() * 0.25;

    state.activeCandle = {
        date: target.date,
        open: target.open,
        high: target.open,
        low: target.open,
        close: target.open,
        volume: 0,
        targetHigh: target.high,
        targetLow: target.low,
        targetClose: target.close,
        targetVolume: target.volume || 0,
        highFirst: highFirst,
        firstTurn: firstTurn,
        secondTurn: secondTurn
    };
    state.currentPrice = target.open;
    updateOrderBook();
    updateCurrencyFromCurrentBar();
    checkLimitOrders();
}

function updateCurrencyFromCurrentBar() {
    if (!state.activeCandle) return;
    state.currency = getBrazilianCurrencyByDate(state.activeCandle.date);
    document.getElementById('eraCurrencyBadge').textContent = state.currency.symbol + ' (Alav. 20x | Teto 100k)';
}

function updateOrderBook() {
    const spread = 0.01;
    state.spread = spread;
    state.bidPrice = Number(Math.max(0.01, state.currentPrice).toFixed(2));
    state.askPrice = Number((state.currentPrice + spread).toFixed(2));
}

function checkExtremeWickTriggers(c) {
    // Garante que Stop Loss e Ordens Limite não sejam pulados caso o pavio toque no alvo
    if (state.position.qty > 0) {
        for (let i = 0; i < state.horizontalLines.length; i++) {
            const line = state.horizontalLines[i];
            if (line.type === 'stoploss' && c.targetLow <= line.price) {
                state.currentPrice = Math.min(c.open, line.price);
                updateOrderBook();
                checkStopLossLines();
                break;
            }
        }
    } else if (state.position.qty < 0) {
        for (let i = 0; i < state.horizontalLines.length; i++) {
            const line = state.horizontalLines[i];
            if (line.type === 'stoploss' && c.targetHigh >= line.price) {
                state.currentPrice = Math.max(c.open, line.price);
                updateOrderBook();
                checkStopLossLines();
                break;
            }
        }
    }

    for (let i = state.horizontalLines.length - 1; i >= 0; i--) {
        const line = state.horizontalLines[i];
        if (line.type === 'buylimit' && (c.targetLow + state.spread) <= line.price) {
            state.currentPrice = Math.max(0.01, line.price - state.spread);
            updateOrderBook();
            checkLimitOrders();
        } else if (line.type === 'selllimit' && c.targetHigh >= line.price) {
            state.currentPrice = line.price;
            updateOrderBook();
            checkLimitOrders();
        }
    }
}

function stepOneSecond(skipRender) {
    if (!state.activeCandle) return;

    state.currentSecond++;
    const c = state.activeCandle;
    const totalSec = B3_CONFIG.secondsPerCandle;
    const progress = state.currentSecond / totalSec;

    if (state.currentSecond >= totalSec) {
        checkExtremeWickTriggers(c);

        c.close = c.targetClose;
        c.high = Math.max(c.high, c.targetHigh);
        c.low = Math.min(c.low, c.targetLow);
        c.volume = c.targetVolume;
        state.currentPrice = c.close;
        updateOrderBook();

        checkStopLossLines();
        checkLimitOrders();

        const nextBar = state.historicalBars[state.currentBarIndex + 1];
        if (nextBar && state.position.qty !== 0) {
            const currentDay = extractDayKey(c.date);
            const nextDay = extractDayKey(nextBar.date);

            if (currentDay !== nextDay) {
                const isShort = state.position.qty < 0;
                const totalPositionValue = Math.abs(state.position.qty) * state.currentPrice;
                const currentEquity = state.balance + calculateFloatingPnl();
                const isLeveraged = currentEquity < totalPositionValue;

                if (isShort || isLeveraged) {
                    const reason = isShort ? 'ZERAGEM VENDA (FIM DIA)' : 'ZERAGEM ALAV. (FIM DIA)';
                    const eodSlip = Number(Math.max(0.01, state.currentPrice * 0.001).toFixed(2));
                    closePosition(reason, eodSlip, B3_CONFIG.deskLiquidationFee);
                    showToast(
                        '⏰ FIM DO PREGÃO (' + formatDateBR(currentDay) + '): ' + (isShort ? 'Posição vendida (Short)' : 'Posição alavancada') + ' encerrada compulsoriamente pela mesa antes da virada do dia (+taxa R$ 25,00).',
                        'error'
                    );
                } else {
                    showToast(
                        '🌙 VIRADA DE PREGÃO (' + formatDateBR(currentDay) + ' → ' + formatDateBR(nextDay) + '): Posição comprada coberta 100% pelo saldo mantida para Swing Trade.'
                    );
                }
            }
        }

        state.renderedCandles.push({
            date: c.date,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume
        });

        if (state.panOffset > 0) {
            state.panOffset++;
        }

        state.currentBarIndex++;
        initActiveCandle();
    } else {
        let waypoint = c.targetClose;
        if (progress < c.firstTurn) {
            waypoint = c.highFirst ? c.targetHigh : c.targetLow;
        } else if (progress < c.secondTurn) {
            waypoint = c.highFirst ? c.targetLow : c.targetHigh;
        }

        const remainingSteps = totalSec - state.currentSecond;
        const pull = (waypoint - state.currentPrice) / Math.max(1, remainingSteps * 0.35);
        const range = Math.max(0.01, c.targetHigh - c.targetLow);
        const noise = (Math.random() - 0.5) * range * 0.25;

        let nextPrice = state.currentPrice + pull + noise;
        nextPrice = Math.min(c.targetHigh, Math.max(c.targetLow, nextPrice));
        nextPrice = Number(nextPrice.toFixed(2));

        state.currentPrice = nextPrice;
        c.close = nextPrice;
        c.high = Math.max(c.high, nextPrice);
        c.low = Math.min(c.low, nextPrice);
        c.volume = Math.round(c.targetVolume * progress);
        updateOrderBook();

        checkStopLossLines();
        checkLimitOrders();
    }

    checkMarginCall();
    if (!skipRender) {
        updateUI();
        drawChart();
    }
}

function stepFullCandle() {
    if (!state.activeCandle) return;
    const remaining = B3_CONFIG.secondsPerCandle - state.currentSecond;
    for (let i = 0; i < remaining; i++) {
        stepOneSecond(i < remaining - 1);
    }
}

function togglePlayPause() {
    if (state.isPlaying) {
        pauseSimulation();
    } else {
        startSimulation();
    }
}

function startSimulation() {
    if (state.isPlaying || !state.activeCandle) return;
    state.isPlaying = true;
    document.getElementById('btnPlayPause').textContent = '⏸ Pausar Pregão';
    state.timerId = setInterval(function() { stepOneSecond(false); }, state.speedMs);
}

function pauseSimulation() {
    state.isPlaying = false;
    const btn = document.getElementById('btnPlayPause');
    if (btn) btn.textContent = '▶ Iniciar Pregão';
    if (state.timerId) {
        clearInterval(state.timerId);
        state.timerId = null;
    }
}

function setSpeed(ms) {
    state.speedMs = ms;
    document.querySelectorAll('.speed-btn[data-speed]').forEach(function(btn) {
        btn.classList.toggle('active', parseInt(btn.dataset.speed, 10) === ms);
    });
    if (state.isPlaying) {
        pauseSimulation();
        startSimulation();
    }
}

function calculateFloatingPnl() {
    const qty = state.position.qty;
    const avgPrice = state.position.avgPrice;
    if (qty === 0) return 0;
    if (qty > 0) {
        return (state.bidPrice - avgPrice) * qty;
    } else {
        return (avgPrice - state.askPrice) * Math.abs(qty);
    }
}

function calculateRequiredMargin() {
    const qty = state.position.qty;
    const avgPrice = state.position.avgPrice;
    if (qty === 0) return 0;
    return Math.abs(qty) * avgPrice * B3_CONFIG.intradayMarginReq;
}

function executeOrder(side, qty, customReason, extraSlippage, deskPenaltyFee) {
    customReason = customReason || null;
    extraSlippage = extraSlippage || 0;
    deskPenaltyFee = deskPenaltyFee || 0;

    qty = Math.floor(Math.abs(qty));
    if (isNaN(qty) || qty <= 0 || !state.activeCandle) return false;

    if (!customReason && qty > B3_CONFIG.maxSharesPerOrder) {
        showToast('Limite realista B3: Máximo de ' + B3_CONFIG.maxSharesPerOrder.toLocaleString('pt-BR') + ' ações por ordem!', 'error');
        return false;
    }

    const bookSlippage = calculateBookSlippagePerShare(qty);
    const totalSlippagePerShare = bookSlippage + extraSlippage;

    const baseExecPrice = side === 'BUY' ? state.askPrice : state.bidPrice;
    const execPrice = side === 'BUY'
        ? Number((baseExecPrice + totalSlippagePerShare).toFixed(2))
        : Number(Math.max(0.01, baseExecPrice - totalSlippagePerShare).toFixed(2));

    const volume = execPrice * qty;
    const fee = Number((volume * B3_CONFIG.b3FeeRate + B3_CONFIG.brokerageFixed + deskPenaltyFee).toFixed(2));
    const slippageCost = Number((((state.spread / 2) + totalSlippagePerShare) * qty).toFixed(2));

    const currentQty = state.position.qty;
    const currentAvg = state.position.avgPrice;
    let tradeRealizedPnl = 0;
    let balanceImpact = 0;

    if (side === 'BUY') {
        if (currentQty >= 0) {
            const newTotalNotional = (currentQty * currentAvg) + volume;
            if (newTotalNotional > B3_CONFIG.maxNotionalLimit) {
                showToast('Teto de Risco B3 atingido: Exposição máxima de ' + formatMoney(B3_CONFIG.maxNotionalLimit) + ' por CPF!', 'error');
                return false;
            }
            const marginNeeded = (volume * B3_CONFIG.intradayMarginReq) + fee;
            const freeMargin = (state.balance + calculateFloatingPnl()) - calculateRequiredMargin();
            if (freeMargin < marginNeeded) {
                showToast('Margem Day Trade insuficiente (exige 5% de garantia + taxas)!', 'error');
                return false;
            }
            state.balance -= fee;
            state.realizedPnl -= fee;
            balanceImpact = -fee;

            const newQty = currentQty + qty;
            state.position.avgPrice = newTotalNotional / newQty;
            state.position.qty = newQty;
        } else {
            const coverQty = Math.min(qty, Math.abs(currentQty));
            const openLongQty = qty - coverQty;

            const coverFee = Number(((coverQty * execPrice) * B3_CONFIG.b3FeeRate + B3_CONFIG.brokerageFixed + deskPenaltyFee).toFixed(2));
            tradeRealizedPnl = Number(((currentAvg - execPrice) * coverQty - coverFee).toFixed(2));
            state.realizedPnl += tradeRealizedPnl;
            state.balance += tradeRealizedPnl;
            balanceImpact = tradeRealizedPnl;

            if (openLongQty > 0) {
                const openVolume = openLongQty * execPrice;
                if (openVolume > B3_CONFIG.maxNotionalLimit) {
                    state.position.qty = 0;
                    state.position.avgPrice = 0;
                    showToast('Short zerado, mas inversão excede o teto de ' + formatMoney(B3_CONFIG.maxNotionalLimit) + '.', 'error');
                } else {
                    const openFee = Number((openVolume * B3_CONFIG.b3FeeRate + B3_CONFIG.brokerageFixed).toFixed(2));
                    const marginNeeded = (openVolume * B3_CONFIG.intradayMarginReq) + openFee;
                    if (state.balance < marginNeeded) {
                        state.position.qty = 0;
                        state.position.avgPrice = 0;
                        showToast('Short zerado, mas margem insuficiente para inverter mão para Long.', 'error');
                    } else {
                        state.balance -= openFee;
                        state.realizedPnl -= openFee;
                        balanceImpact -= openFee;
                        state.position.qty = openLongQty;
                        state.position.avgPrice = execPrice;
                    }
                }
            } else {
                state.position.qty = currentQty + coverQty;
                if (state.position.qty === 0) state.position.avgPrice = 0;
            }
        }
    } else if (side === 'SELL') {
        if (currentQty <= 0) {
            const newTotalNotional = (Math.abs(currentQty) * currentAvg) + volume;
            if (newTotalNotional > B3_CONFIG.maxNotionalLimit) {
                showToast('Teto de Risco B3 atingido: Exposição máxima de ' + formatMoney(B3_CONFIG.maxNotionalLimit) + ' por CPF!', 'error');
                return false;
            }
            const marginNeeded = (volume * B3_CONFIG.intradayMarginReq) + fee;
            const freeMargin = (state.balance + calculateFloatingPnl()) - calculateRequiredMargin();
            if (freeMargin < marginNeeded) {
                showToast('Margem Day Trade insuficiente (exige 5% de garantia + taxas)!', 'error');
                return false;
            }
            state.balance -= fee;
            state.realizedPnl -= fee;
            balanceImpact = -fee;

            const newQty = currentQty - qty;
            state.position.avgPrice = newTotalNotional / Math.abs(newQty);
            state.position.qty = newQty;
        } else {
            const sellLongQty = Math.min(qty, currentQty);
            const openShortQty = qty - sellLongQty;

            const sellFee = Number(((sellLongQty * execPrice) * B3_CONFIG.b3FeeRate + B3_CONFIG.brokerageFixed + deskPenaltyFee).toFixed(2));
            tradeRealizedPnl = Number(((execPrice - currentAvg) * sellLongQty - sellFee).toFixed(2));
            state.realizedPnl += tradeRealizedPnl;
            state.balance += tradeRealizedPnl;
            balanceImpact = tradeRealizedPnl;

            if (openShortQty > 0) {
                const openVolume = openShortQty * execPrice;
                if (openVolume > B3_CONFIG.maxNotionalLimit) {
                    state.position.qty = 0;
                    state.position.avgPrice = 0;
                    showToast('Long zerado, mas inversão excede o teto de ' + formatMoney(B3_CONFIG.maxNotionalLimit) + '.', 'error');
                } else {
                    const openFee = Number((openVolume * B3_CONFIG.b3FeeRate + B3_CONFIG.brokerageFixed).toFixed(2));
                    const marginNeeded = (openVolume * B3_CONFIG.intradayMarginReq) + openFee;
                    if (state.balance < marginNeeded) {
                        state.position.qty = 0;
                        state.position.avgPrice = 0;
                        showToast('Long zerado, mas margem insuficiente para inverter para Short.', 'error');
                    } else {
                        state.balance -= openFee;
                        state.realizedPnl -= openFee;
                        balanceImpact -= openFee;
                        state.position.qty = -openShortQty;
                        state.position.avgPrice = execPrice;
                    }
                }
            } else {
                state.position.qty = currentQty - sellLongQty;
                if (state.position.qty === 0) state.position.avgPrice = 0;
            }
        }
    }

    const opLabel = customReason || (side === 'BUY' ? 'COMPRA' : 'VENDA');

    state.tradeHistory.unshift({
        date: formatDateBR(state.activeCandle.date),
        second: state.currentSecond + 's',
        ticker: state.ticker,
        side: opLabel,
        isBuy: side === 'BUY',
        qty: qty,
        price: execPrice,
        costs: fee + slippageCost,
        pnl: tradeRealizedPnl,
        balanceImpact: Number(balanceImpact.toFixed(2))
    });

    updateUI();
    return true;
}

function closePosition(customReason, extraSlippage, deskPenaltyFee) {
    const qty = state.position.qty;
    if (qty === 0) return false;
    let ok = false;
    if (qty > 0) {
        ok = executeOrder('SELL', qty, customReason, extraSlippage, deskPenaltyFee);
    } else {
        ok = executeOrder('BUY', Math.abs(qty), customReason, extraSlippage, deskPenaltyFee);
    }
    if (ok && !customReason) {
        showToast('Posição Day Trade zerada a mercado.');
    }
    return ok;
}

function checkStopLossLines() {
    if (state.position.qty === 0 || state.horizontalLines.length === 0) return;

    const isLong = state.position.qty > 0;
    const isShort = state.position.qty < 0;
    let triggeredIdx = -1;

    for (let i = 0; i < state.horizontalLines.length; i++) {
        const line = state.horizontalLines[i];
        if (line.type !== 'stoploss') continue;

        if (isLong && state.currentPrice <= line.price) {
            triggeredIdx = i;
            break;
        }
        if (isShort && state.currentPrice >= line.price) {
            triggeredIdx = i;
            break;
        }
    }

    if (triggeredIdx !== -1) {
        const triggeredLine = state.horizontalLines.splice(triggeredIdx, 1)[0];
        state.hoveredLineIndex = -1;
        state.draggingLineIndex = -1;

        const stopSlippage = Math.random() < 0.5 ? 0.01 : 0.02;
        const ok = closePosition('STOP LOSS', stopSlippage, 0);
        if (ok && state.tradeHistory.length > 0) {
            showToast(
                '🛑 STOP LOSS ACIONADO em ' + formatMoney(triggeredLine.price) +
                '! Saída executada a ' + formatMoney(state.tradeHistory[0].price) + '.',
                'error'
            );
        }
    }
}

function checkLimitOrders() {
    if (state.horizontalLines.length === 0 || !state.activeCandle) return;

    for (let i = state.horizontalLines.length - 1; i >= 0; i--) {
        const line = state.horizontalLines[i];
        if (line.type !== 'buylimit' && line.type !== 'selllimit') continue;

        const triggeredBuy = line.type === 'buylimit' && state.askPrice <= line.price;
        const triggeredSell = line.type === 'selllimit' && state.bidPrice >= line.price;

        if (triggeredBuy || triggeredSell) {
            state.horizontalLines.splice(i, 1);
            state.hoveredLineIndex = -1;
            state.draggingLineIndex = -1;

            const side = triggeredBuy ? 'BUY' : 'SELL';
            const label = triggeredBuy ? 'COMPRA LIMITE' : 'VENDA LIMITE';
            const orderQty = line.qty || 100;

            const ok = executeOrder(side, orderQty, label, 0, 0);
            if (ok) {
                showToast(
                    '🎯 ' + label + ' EXECUTADA (' + orderQty + ' ações) em ' + formatMoney(line.price) + '!',
                    triggeredBuy ? 'success' : 'error'
                );
            }
        }
    }
}

function checkMarginCall() {
    if (state.position.qty === 0) return;
    const equity = state.balance + calculateFloatingPnl();
    const totalNotional = Math.abs(state.position.qty) * state.currentPrice;
    if (equity < totalNotional * B3_CONFIG.maintenanceMargin) {
        showToast('⚠️ STOP COMPULSÓRIO DA MESA B3! Prejuízo atingiu limite de garantia (+taxa mesa R$ 25,00).', 'error');
        closePosition('STOP MESA B3', 0.02, B3_CONFIG.deskLiquidationFee);
    }
}

function calculateEMA(closes, period) {
    period = period || 9;
    const k = 2 / (period + 1);
    const ema = [];
    let prev = closes[0];
    for (let i = 0; i < closes.length; i++) {
        const val = i === 0 ? closes[i] : closes[i] * k + prev * (1 - k);
        ema.push(val);
        prev = val;
    }
    return ema;
}

function calculateBollinger(closes, period, mult) {
    period = period || 20;
    mult = mult || 2;
    const upper = [];
    const lower = [];
    for (let i = 0; i < closes.length; i++) {
        if (i < period - 1) {
            upper.push(null);
            lower.push(null);
            continue;
        }
        const slice = closes.slice(i - period + 1, i + 1);
        const mean = slice.reduce(function(a, b) { return a + b; }, 0) / period;
        const variance = slice.reduce(function(a, b) { return a + Math.pow(b - mean, 2); }, 0) / period;
        const std = Math.sqrt(variance);
        upper.push(mean + mult * std);
        lower.push(mean - mult * std);
    }
    return { upper: upper, lower: lower };
}

function drawChart() {
    const canvas = document.getElementById('marketCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const allCandles = state.renderedCandles.slice();
    if (state.activeCandle) allCandles.push(state.activeCandle);
    if (allCandles.length === 0) return;

    const total = allCandles.length;
    const slots = Math.max(4, Math.min(200, state.visibleSlots));
    const maxPan = Math.max(0, total - Math.min(total, slots));
    state.panOffset = Math.min(maxPan, Math.max(0, state.panOffset));

    const endIdx = total - state.panOffset;
    const startIdx = Math.max(0, endIdx - slots);
    const visible = allCandles.slice(startIdx, endIdx);

    const closesAll = allCandles.map(function(c) { return c.close; });
    const emaAll = calculateEMA(closesAll, 9);
    const bbAll = calculateBollinger(closesAll, 20, 2);

    const emaVisible = emaAll.slice(startIdx, endIdx);
    const bbUpperVisible = bbAll.upper.slice(startIdx, endIdx);
    const bbLowerVisible = bbAll.lower.slice(startIdx, endIdx);

    const padLeft = 16;
    const padRight = 84;
    const padTop = 36;
    const padBottom = 26;
    const chartW = w - padLeft - padRight;
    const chartH = h - padTop - padBottom;

    let minP = Infinity;
    let maxP = -Infinity;
    visible.forEach(function(c, idx) {
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
        if (bbLowerVisible[idx] && bbLowerVisible[idx] < minP) minP = bbLowerVisible[idx];
        if (bbUpperVisible[idx] && bbUpperVisible[idx] > maxP) maxP = bbUpperVisible[idx];
    });

    state.horizontalLines.forEach(function(line) {
        if (line.price < minP) minP = line.price;
        if (line.price > maxP) maxP = line.price;
    });

    const rawRange = maxP - minP || (state.currentPrice * 0.005) || 0.05;
    const midP = ((maxP + minP) / 2) + state.pricePanOffset;
    const scaledHalfRange = (rawRange * 0.58) / state.verticalScale;

    minP = midP - scaledHalfRange;
    maxP = midP + scaledHalfRange;

    const priceToY = function(p) { return padTop + chartH - ((p - minP) / (maxP - minP)) * chartH; };
    const yToPrice = function(y) { return minP + ((padTop + chartH - y) / chartH) * (maxP - minP); };

    const stepX = chartW / slots;
    const candleW = Math.min(80, Math.max(2, stepX * 0.65));

    state.chartBounds = {
        padLeft: padLeft, padRight: padRight, padTop: padTop, padBottom: padBottom,
        chartW: chartW, chartH: chartH, minP: minP, maxP: maxP,
        visible: visible, slots: slots, stepX: stepX, priceToY: priceToY, yToPrice: yToPrice
    };

    ctx.strokeStyle = '#1e2433';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#8b95a5';
    ctx.font = '11px JetBrains Mono, monospace';

    const gridSteps = 6;
    for (let i = 0; i <= gridSteps; i++) {
        const p = minP + ((maxP - minP) / gridSteps) * i;
        const y = priceToY(p);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(w - padRight, y);
        ctx.stroke();
        ctx.fillText(p.toFixed(2), w - padRight + 8, y + 4);
    }

    ctx.strokeStyle = '#2a3042';
    ctx.beginPath();
    ctx.moveTo(w - padRight, padTop);
    ctx.lineTo(w - padRight, padTop + chartH);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, chartW, chartH);
    ctx.clip();

    // Histograma de Volume
    let maxVol = 0;
    visible.forEach(function(c) {
        if ((c.volume || 0) > maxVol) maxVol = c.volume;
    });

    if (maxVol > 0) {
        const volAreaHeight = chartH * 0.22;
        const baseLineY = padTop + chartH;

        ctx.save();
        ctx.font = 'bold 9px JetBrains Mono, monospace';
        ctx.textAlign = 'center';

        visible.forEach(function(c, idx) {
            const vol = c.volume || 0;
            if (vol <= 0) return;

            const xCenter = padLeft + (idx + 0.5) * stepX;
            const isBull = c.close >= c.open;
            const barH = (vol / maxVol) * volAreaHeight;
            const barTopY = baseLineY - barH;

            ctx.fillStyle = isBull ? 'rgba(0, 200, 83, 0.30)' : 'rgba(255, 61, 87, 0.30)';
            ctx.fillRect(xCenter - candleW / 2, barTopY, candleW, barH);

            if (stepX >= 28) {
                ctx.fillStyle = isBull ? 'rgba(0, 230, 118, 0.90)' : 'rgba(255, 110, 128, 0.90)';
                ctx.fillText(formatCompactVolume(vol), xCenter, Math.max(padTop + 12, barTopY - 3));
            }
        });

        ctx.restore();
    }

    // Bandas de Bollinger
    ctx.strokeStyle = 'rgba(41, 98, 255, 0.5)';
    ctx.lineWidth = 1.2;
    ['upper', 'lower'].forEach(function(band) {
        const arr = band === 'upper' ? bbUpperVisible : bbLowerVisible;
        ctx.beginPath();
        let started = false;
        arr.forEach(function(val, idx) {
            if (val === null) return;
            const x = padLeft + (idx + 0.5) * stepX;
            const y = priceToY(val);
            if (!started) {
                ctx.moveTo(x, y);
                started = true;
            } else {
                ctx.lineTo(x, y);
            }
        });
        ctx.stroke();
    });

    // MME 9
    ctx.strokeStyle = '#ffb300';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    emaVisible.forEach(function(val, idx) {
        const x = padLeft + (idx + 0.5) * stepX;
        const y = priceToY(val);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Candles
    visible.forEach(function(c, idx) {
        const xCenter = padLeft + (idx + 0.5) * stepX;
        const isBull = c.close >= c.open;
        const color = isBull ? '#00c853' : '#ff3d57';

        ctx.strokeStyle = color;
        ctx.lineWidth = Math.min(2.5, Math.max(1.2, candleW * 0.1));
        ctx.beginPath();
        ctx.moveTo(xCenter, priceToY(c.high));
        ctx.lineTo(xCenter, priceToY(c.low));
        ctx.stroke();

        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const bodyH = Math.max(2, Math.abs(yClose - yOpen));
        ctx.fillStyle = color;
        ctx.fillRect(xCenter - candleW / 2, Math.min(yOpen, yClose), candleW, bodyH);
    });

    ctx.restore();

    // Linha de Preço Atual
    const curY = priceToY(state.currentPrice);
    if (curY >= padTop && curY <= padTop + chartH) {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = '#2962ff';
        ctx.beginPath();
        ctx.moveTo(padLeft, curY);
        ctx.lineTo(w - padRight, curY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#2962ff';
        ctx.fillRect(w - padRight + 2, curY - 9, 78, 18);
        ctx.fillStyle = '#fff';
        ctx.fillText(state.currentPrice.toFixed(2), w - padRight + 8, curY + 4);
    }

    // Linha de Preço Médio da Posição
    if (state.position.qty !== 0) {
        const posY = priceToY(state.position.avgPrice);
        if (posY >= padTop && posY <= padTop + chartH) {
            ctx.setLineDash([2, 3]);
            ctx.strokeStyle = state.position.qty > 0 ? '#00c853' : '#2962ff';
            ctx.beginPath();
            ctx.moveTo(padLeft, posY);
            ctx.lineTo(w - padRight, posY);
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }

    // Linhas Horizontais (Suporte, Stop Loss, Limites)
    state.horizontalLines.forEach(function(line, idx) {
        const ly = priceToY(line.price);
        if (ly < padTop || ly > padTop + chartH) return;

        const isHovered = idx === state.hoveredLineIndex || idx === state.draggingLineIndex;
        let lineColor = '#ff3d57';
        let labelText = 'STOP ' + line.price.toFixed(2);
        let darkText = false;

        if (line.type === 'support') {
            lineColor = '#00c853';
            labelText = 'SUP ' + line.price.toFixed(2);
            darkText = true;
        } else if (line.type === 'buylimit') {
            lineColor = '#2962ff';
            labelText = 'C.LIM ' + line.price.toFixed(2);
        } else if (line.type === 'selllimit') {
            lineColor = '#ff9100';
            labelText = 'V.LIM ' + line.price.toFixed(2);
            darkText = true;
        }

        ctx.save();
        ctx.setLineDash(isHovered ? [] : [6, 4]);
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = isHovered ? 2.6 : 1.6;
        ctx.beginPath();
        ctx.moveTo(padLeft, ly);
        ctx.lineTo(w - padRight, ly);
        ctx.stroke();

        if (isHovered) {
            const handleX = padLeft + chartW / 2;
            const qtyInfo = line.qty ? (' (' + line.qty + 'x)') : '';
            ctx.fillStyle = lineColor;
            ctx.fillRect(handleX - 75, ly - 9, 150, 18);
            ctx.fillStyle = darkText ? '#0b0e14' : '#ffffff';
            ctx.font = 'bold 10px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('↕ MOVER' + qtyInfo + ' / 2x APAGAR', handleX, ly + 3);
            ctx.textAlign = 'left';
        }
        ctx.restore();

        ctx.fillStyle = lineColor;
        ctx.fillRect(w - padRight + 2, ly - 9, 80, 18);
        ctx.fillStyle = darkText ? '#0b0e14' : '#ffffff';
        ctx.font = 'bold 10px JetBrains Mono, monospace';
        ctx.fillText(labelText, w - padRight + 5, ly + 3);
        ctx.font = '11px JetBrains Mono, monospace';
    });

    // Pré-visualização do modo de desenho
    if (state.drawingMode && state.mouseY !== null) {
        if (state.mouseY >= padTop && state.mouseY <= padTop + chartH) {
            const previewPrice = yToPrice(state.mouseY);
            let previewColor = 'rgba(255, 61, 87, 0.75)';
            let previewLabel = 'STOP ' + previewPrice.toFixed(2);

            if (state.drawingMode === 'support') {
                previewColor = 'rgba(0, 200, 83, 0.75)';
                previewLabel = 'SUP ' + previewPrice.toFixed(2);
            } else if (state.drawingMode === 'buylimit') {
                previewColor = 'rgba(41, 98, 255, 0.85)';
                previewLabel = 'C.LIM ' + previewPrice.toFixed(2);
            } else if (state.drawingMode === 'selllimit') {
                previewColor = 'rgba(255, 145, 0, 0.85)';
                previewLabel = 'V.LIM ' + previewPrice.toFixed(2);
            }

            ctx.save();
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = previewColor;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(padLeft, state.mouseY);
            ctx.lineTo(w - padRight, state.mouseY);
            ctx.stroke();
            ctx.restore();

            ctx.fillStyle = previewColor;
            ctx.fillRect(w - padRight + 2, state.mouseY - 9, 80, 18);
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 10px JetBrains Mono, monospace';
            ctx.fillText(previewLabel, w - padRight + 5, state.mouseY + 3);
        }
    }

    // Inspeção de Candle ao passar o mouse
    let inspectedCandle = state.activeCandle || visible[visible.length - 1];
    let inspectedLabel = state.timeframeMinutes + 'm #' + (state.currentBarIndex + 1);
    let isHoveringCandle = false;

    if (
        state.mouseX !== null && state.mouseY !== null &&
        state.mouseX >= padLeft && state.mouseX <= padLeft + chartW &&
        state.mouseY >= padTop && state.mouseY <= padTop + chartH
    ) {
        const hoverSlotIdx = Math.floor((state.mouseX - padLeft) / stepX);
        if (hoverSlotIdx >= 0 && hoverSlotIdx < visible.length) {
            inspectedCandle = visible[hoverSlotIdx];
            const globalBarNumber = startIdx + hoverSlotIdx + 1;
            const timePart = String(inspectedCandle.date || '').split(' ')[1] || ('#' + globalBarNumber);
            inspectedLabel = state.timeframeMinutes + 'm ' + timePart;
            isHoveringCandle = true;

            const snapX = padLeft + (hoverSlotIdx + 0.5) * stepX;
            ctx.save();
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(snapX, padTop);
            ctx.lineTo(snapX, padTop + chartH);
            ctx.stroke();

            if (maxVol > 0 && (inspectedCandle.volume || 0) > 0) {
                const volAreaHeight = chartH * 0.22;
                const barH = (inspectedCandle.volume / maxVol) * volAreaHeight;
                ctx.setLineDash([]);
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.2;
                ctx.strokeRect(snapX - candleW / 2, padTop + chartH - barH, candleW, barH);
            }
            ctx.restore();
        }
    }

    if (inspectedCandle) {
        const c = inspectedCandle;
        const zoomPct = Math.round((30 / slots) * 100);
        const timerInfo = isHoveringCandle
            ? ' [INSPEÇÃO]'
            : (' (' + state.currentSecond + 's/' + B3_CONFIG.secondsPerCandle + 's)');

        document.getElementById('ohlcTooltip').textContent =
            inspectedLabel +
            ' | A: ' + c.open.toFixed(2) +
            ' | M: ' + c.high.toFixed(2) +
            ' | m: ' + c.low.toFixed(2) +
            ' | F: ' + c.close.toFixed(2) +
            ' | Vol: ' + formatMoney(c.volume || 0) + ' (' + formatCompactVolume(c.volume) + ')' +
            timerInfo + ' | Zoom: ' + zoomPct + '%';
    }
}

function findLineNearY(mouseY, tolerancePx) {
    tolerancePx = tolerancePx || 7;
    if (!state.chartBounds || state.horizontalLines.length === 0) return -1;
    const priceToY = state.chartBounds.priceToY;
    let closestIdx = -1;
    let minDist = Infinity;

    state.horizontalLines.forEach(function(line, idx) {
        const ly = priceToY(line.price);
        const dist = Math.abs(mouseY - ly);
        if (dist <= tolerancePx && dist < minDist) {
            minDist = dist;
            closestIdx = idx;
        }
    });
    return closestIdx;
}

function getLineDisplayName(type) {
    if (type === 'support') return 'Suporte';
    if (type === 'buylimit') return 'Compra Limite';
    if (type === 'selllimit') return 'Venda Limite';
    return 'Stop Loss';
}

function setDrawingMode(mode) {
    state.drawingMode = state.drawingMode === mode ? null : mode;
    const canvas = document.getElementById('marketCanvas');
    const btnSup = document.getElementById('btnAddSupport');
    const btnStop = document.getElementById('btnAddStopLoss');
    const btnBuyLim = document.getElementById('btnAddBuyLimit');
    const btnSellLim = document.getElementById('btnAddSellLimit');
    const hint = document.getElementById('uiDrawHint');

    if (btnSup) btnSup.classList.toggle('active', state.drawingMode === 'support');
    if (btnStop) btnStop.classList.toggle('active', state.drawingMode === 'stoploss');
    if (btnBuyLim) btnBuyLim.classList.toggle('active', state.drawingMode === 'buylimit');
    if (btnSellLim) btnSellLim.classList.toggle('active', state.drawingMode === 'selllimit');
    canvas.classList.toggle('drawing-mode', state.drawingMode !== null);

    if (state.drawingMode === 'support') {
        hint.textContent = 'Modo Suporte: Clique no gráfico no preço desejado para traçar a linha verde.';
        hint.classList.add('active-mode');
    } else if (state.drawingMode === 'stoploss') {
        hint.textContent = 'Modo Stop Loss: Clique no gráfico no preço desejado (ao tocar na linha, a posição será encerrada automaticamente).';
        hint.classList.add('active-mode');
    } else if (state.drawingMode === 'buylimit') {
        hint.textContent = 'Modo Compra Limite: Clique ABAIXO do preço atual para apregoar compra automática com a quantidade da boleta.';
        hint.classList.add('active-mode');
    } else if (state.drawingMode === 'selllimit') {
        hint.textContent = 'Modo Venda Limite: Clique ACIMA do preço atual para apregoar venda automática com a quantidade da boleta.';
        hint.classList.add('active-mode');
    } else {
        hint.textContent = 'Scroll: Zoom | Shift + Scroll: Zoom vertical | Arrastar: Mover gráfico livremente (lados e cima/baixo) | 2x Clique na linha: Apagar';
        hint.classList.remove('active-mode');
    }
    drawChart();
}

function setupCanvasInteractions() {
    const canvas = document.getElementById('marketCanvas');
    if (!canvas) return;
    canvas.style.cursor = 'grab';

    canvas.addEventListener('wheel', function(e) {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const isOverPriceAxis = state.chartBounds && mouseX > (rect.width - state.chartBounds.padRight);

        if (isOverPriceAxis || e.shiftKey) {
            const factor = e.deltaY < 0 ? 1.18 : 0.85;
            state.verticalScale = Math.min(12.0, Math.max(0.20, state.verticalScale * factor));
        } else {
            const step = Math.max(1, Math.round(state.visibleSlots * 0.15));
            if (e.deltaY < 0) {
                state.visibleSlots = Math.max(4, state.visibleSlots - step);
            } else {
                state.visibleSlots = Math.min(200, state.visibleSlots + step);
            }
        }
        drawChart();
    }, { passive: false });

    canvas.addEventListener('mousedown', function(e) {
        if (e.button !== 0) return;
        const rect = canvas.getBoundingClientRect();
        const y = e.clientY - rect.top;

        if (state.drawingMode && state.chartBounds) {
            const padTop = state.chartBounds.padTop;
            const chartH = state.chartBounds.chartH;
            const yToPrice = state.chartBounds.yToPrice;

            if (y >= padTop && y <= padTop + chartH) {
                const price = Number(yToPrice(y).toFixed(2));
                const type = state.drawingMode;
                const orderQty = parseInt(document.getElementById('orderQty').value, 10) || 100;

                if (type === 'buylimit' && price >= state.askPrice) {
                    showToast('Compra Limite deve ser posicionada ABAIXO do Ask atual (' + formatMoney(state.askPrice) + ').', 'error');
                    return;
                }
                if (type === 'selllimit' && price <= state.bidPrice) {
                    showToast('Venda Limite deve ser posicionada ACIMA do Bid atual (' + formatMoney(state.bidPrice) + ').', 'error');
                    return;
                }

                state.horizontalLines.push({
                    id: Date.now() + Math.random(),
                    type: type,
                    price: price,
                    qty: (type === 'buylimit' || type === 'selllimit') ? orderQty : 0
                });

                const qtyLabel = (type === 'buylimit' || type === 'selllimit') ? (' (' + orderQty + ' ações)') : '';
                showToast(getLineDisplayName(type) + qtyLabel + ' marcada em ' + formatMoney(price));
                setDrawingMode(null);

                if (type === 'stoploss') {
                    checkStopLossLines();
                    updateUI();
                } else if (type === 'buylimit' || type === 'selllimit') {
                    checkLimitOrders();
                    updateUI();
                }
                drawChart();
            }
            return;
        }

        const lineIdx = findLineNearY(y);
        if (lineIdx !== -1) {
            state.draggingLineIndex = lineIdx;
            canvas.style.cursor = 'ns-resize';
            return;
        }

        state.isDraggingChart = true;
        state.dragStartX = e.clientX;
        state.dragStartY = e.clientY;
        state.dragStartPan = state.panOffset;
        state.dragStartPricePan = state.pricePanOffset;
        canvas.style.cursor = 'grabbing';
    });

    canvas.addEventListener('mousemove', function(e) {
        const rect = canvas.getBoundingClientRect();
        state.mouseX = e.clientX - rect.left;
        state.mouseY = e.clientY - rect.top;

        if (state.draggingLineIndex !== -1 && state.chartBounds) {
            const padTop = state.chartBounds.padTop;
            const chartH = state.chartBounds.chartH;
            const yToPrice = state.chartBounds.yToPrice;
            const clampedY = Math.min(padTop + chartH, Math.max(padTop, state.mouseY));
            const newPrice = Number(yToPrice(clampedY).toFixed(2));
            state.horizontalLines[state.draggingLineIndex].price = newPrice;
            drawChart();
            return;
        }

        if (state.isDraggingChart && state.chartBounds) {
            const dx = e.clientX - state.dragStartX;
            const pxPerCandle = state.chartBounds.stepX || 10;
            const candlesMoved = Math.round(dx / pxPerCandle);
            state.panOffset = Math.max(0, state.dragStartPan + candlesMoved);

            const dy = e.clientY - state.dragStartY;
            const priceRange = state.chartBounds.maxP - state.chartBounds.minP;
            const pricePerPx = priceRange / Math.max(1, state.chartBounds.chartH);
            state.pricePanOffset = state.dragStartPricePan + (dy * pricePerPx);

            drawChart();
            return;
        }

        if (!state.drawingMode) {
            const hoverIdx = findLineNearY(state.mouseY);
            if (hoverIdx !== state.hoveredLineIndex) {
                state.hoveredLineIndex = hoverIdx;
                canvas.classList.toggle('hover-line', hoverIdx !== -1);
                canvas.style.cursor = hoverIdx !== -1 ? 'ns-resize' : 'grab';
            }
        }
        drawChart();
    });

    window.addEventListener('mouseup', function() {
        if (state.draggingLineIndex !== -1) {
            const movedLine = state.horizontalLines[state.draggingLineIndex];
            state.draggingLineIndex = -1;
            if (movedLine) {
                showToast(getLineDisplayName(movedLine.type) + ' ajustada para ' + formatMoney(movedLine.price));
                if (movedLine.type === 'stoploss') {
                    checkStopLossLines();
                    updateUI();
                    drawChart();
                } else if (movedLine.type === 'buylimit' || movedLine.type === 'selllimit') {
                    checkLimitOrders();
                    updateUI();
                    drawChart();
                }
            }
        }
        if (state.isDraggingChart) {
            state.isDraggingChart = false;
            canvas.style.cursor = state.drawingMode ? 'crosshair' : 'grab';
        }
    });

    canvas.addEventListener('dblclick', function(e) {
        const rect = canvas.getBoundingClientRect();
        const y = e.clientY - rect.top;
        const lineIdx = findLineNearY(y);
        if (lineIdx !== -1) {
            const removed = state.horizontalLines.splice(lineIdx, 1)[0];
            state.hoveredLineIndex = -1;
            canvas.classList.remove('hover-line');
            drawChart();
            showToast('Linha de ' + getLineDisplayName(removed.type) + ' (' + formatMoney(removed.price) + ') removida.');
        }
    });

    canvas.addEventListener('contextmenu', function(e) {
        const rect = canvas.getBoundingClientRect();
        const y = e.clientY - rect.top;
        const lineIdx = findLineNearY(y);
        if (lineIdx !== -1) {
            e.preventDefault();
            const removed = state.horizontalLines.splice(lineIdx, 1)[0];
            state.hoveredLineIndex = -1;
            canvas.classList.remove('hover-line');
            drawChart();
            showToast('Linha de ' + getLineDisplayName(removed.type) + ' (' + formatMoney(removed.price) + ') removida.');
        }
    });

    canvas.addEventListener('mouseleave', function() {
        state.mouseX = null;
        state.mouseY = null;
        drawChart();
    });
}

function updateUI() {
    const floatingPnl = calculateFloatingPnl();
    const equity = state.balance + floatingPnl;
    const margin = calculateRequiredMargin();
    const freeBalance = Math.max(0, equity - margin);

    document.getElementById('uiEquity').textContent = formatMoney(equity);
    document.getElementById('uiBalance').textContent = formatMoney(freeBalance);
    document.getElementById('uiMargin').textContent = formatMoney(margin);

    const elFloat = document.getElementById('uiFloatingPnl');
    elFloat.textContent = formatMoney(floatingPnl);
    elFloat.className = 'metric-value ' + (floatingPnl > 0 ? 'positive' : floatingPnl < 0 ? 'negative' : 'neutral');

    const elRealized = document.getElementById('uiRealizedPnl');
    elRealized.textContent = formatMoney(state.realizedPnl);
    elRealized.className = 'metric-value ' + (state.realizedPnl > 0 ? 'positive' : state.realizedPnl < 0 ? 'negative' : 'neutral');

    const totalSec = B3_CONFIG.secondsPerCandle;
    document.getElementById('uiCandleTimer').textContent = String(state.currentSecond).padStart(2, '0') + 's / ' + totalSec + 's';
    document.getElementById('uiCandleProgress').style.width = ((state.currentSecond / totalSec) * 100) + '%';
    document.getElementById('uiTicker').textContent = state.ticker + ' (' + state.timeframeMinutes + 'm)';

    if (state.activeCandle) {
        document.getElementById('uiDate').textContent = 'Pregão: ' + formatDateBR(state.activeCandle.date);
        document.getElementById('uiPrice').textContent = formatMoney(state.currentPrice);
        const chg = ((state.currentPrice - state.activeCandle.open) / state.activeCandle.open) * 100;
        const elChg = document.getElementById('uiChange');
        elChg.textContent = (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%';
        elChg.className = 'price-change ' + (chg >= 0 ? 'positive' : 'negative');
    }

    document.getElementById('uiAskPrice').textContent = formatMoney(state.askPrice);
    document.getElementById('uiBidPrice').textContent = formatMoney(state.bidPrice);
    document.getElementById('uiSpread').textContent = formatMoney(state.spread);

    const qty = parseInt(document.getElementById('orderQty').value, 10) || 0;
    const totalVol = qty * state.currentPrice;
    const estFee = totalVol * B3_CONFIG.b3FeeRate + (qty > 0 ? B3_CONFIG.brokerageFixed : 0);
    const bookSlip = calculateBookSlippagePerShare(qty);
    const estSlip = ((state.spread / 2) + bookSlip) * qty;

    document.getElementById('uiOrderTotal').textContent = formatMoney(totalVol);
    document.getElementById('uiOrderFee').textContent = formatMoney(estFee);
    document.getElementById('uiOrderSlippage').textContent = formatMoney(estSlip);

    const posDiv = document.getElementById('positionDetails');
    const btnClose = document.getElementById('btnClosePos');

    if (state.position.qty === 0) {
        posDiv.className = 'empty-state';
        posDiv.textContent = 'Nenhuma posição aberta no momento.';
        btnClose.disabled = true;
    } else {
        btnClose.disabled = false;
        posDiv.className = 'pos-grid';
        const isLong = state.position.qty > 0;
        const pnlPct = isLong
            ? ((state.bidPrice - state.position.avgPrice) / state.position.avgPrice) * 100
            : ((state.position.avgPrice - state.askPrice) / state.position.avgPrice) * 100;
        const volumePos = Math.abs(state.position.qty) * state.currentPrice;
        const dirClass = isLong ? 'positive' : 'sell-blue';
        const dirText = isLong ? 'COMPRADO (Long)' : 'VENDIDO (Short)';
        const retClass = pnlPct >= 0 ? 'positive' : 'negative';
        const retText = (pnlPct >= 0 ? '+' : '') + pnlPct.toFixed(2) + '%';

        posDiv.innerHTML =
            '<div class="pos-item"><span>Direção</span><strong class="' + dirClass + '">' + dirText + '</strong></div>' +
            '<div class="pos-item"><span>Quantidade</span><strong class="mono">' + Math.abs(state.position.qty) + ' ações</strong></div>' +
            '<div class="pos-item"><span>Preço Médio</span><strong class="mono">' + formatMoney(state.position.avgPrice) + '</strong></div>' +
            '<div class="pos-item"><span>Preço Atual</span><strong class="mono">' + formatMoney(state.currentPrice) + '</strong></div>' +
            '<div class="pos-item"><span>Exposição Total</span><strong class="mono">' + formatMoney(volumePos) + '</strong></div>' +
            '<div class="pos-item"><span>Variação Ativo (%)</span><strong class="mono ' + retClass + '">' + retText + '</strong></div>';
    }

    const tbody = document.getElementById('tradeHistoryBody');
    tbody.innerHTML = state.tradeHistory.slice(0, 40).map(function(t) {
        const sideClass = (t.side.indexOf('STOP') !== -1 || t.side.indexOf('ZERAGEM') !== -1) ? 'negative' : (t.isBuy ? 'positive' : 'sell-blue');
        const pnlClass = t.pnl > 0 ? 'positive' : t.pnl < 0 ? 'negative' : '';
        const pnlText = t.pnl !== 0 ? formatMoney(t.pnl) : '--';
        const timeShort = t.date.indexOf(' ') !== -1 ? t.date.split(' ')[1] : t.date.substring(0, 5);
        return '<tr>' +
            '<td>' + escapeHTML(timeShort) + '</td>' +
            '<td class="' + sideClass + '"><strong>' + escapeHTML(t.side) + '</strong></td>' +
            '<td class="mono">' + t.qty + '</td>' +
            '<td class="mono">' + formatMoney(t.price) + '</td>' +
            '<td class="mono ' + pnlClass + '">' + pnlText + '</td>' +
            '</tr>';
    }).join('');
}

function showToast(msg, type) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    if (type === 'error') toast.style.borderLeftColor = 'var(--red)';
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(function() { toast.remove(); }, 4500);
}

function generateQuantReportExcel() {
    if (state.tradeHistory.length === 0) {
        showToast('Realize pelo menos uma operação antes de exportar o relatório.', 'error');
        return;
    }

    const tradesChronological = state.tradeHistory.slice().reverse();
    const closedTrades = tradesChronological.filter(function(t) { return t.pnl !== 0; });
    const initialCap = B3_CONFIG.initialBalance;
    const floatingPnl = calculateFloatingPnl();
    const currentEquity = state.balance + floatingPnl;
    const netProfit = currentEquity - initialCap;
    const roiPct = (netProfit / initialCap) * 100;

    const wins = closedTrades.filter(function(t) { return t.pnl > 0; });
    const losses = closedTrades.filter(function(t) { return t.pnl < 0; });
    const totalClosed = closedTrades.length;
    const winRatePct = totalClosed > 0 ? (wins.length / totalClosed) * 100 : 0;
    const lossRatePct = totalClosed > 0 ? (losses.length / totalClosed) * 100 : 0;

    const grossProfit = wins.reduce(function(acc, t) { return acc + t.pnl; }, 0);
    const grossLoss = Math.abs(losses.reduce(function(acc, t) { return acc + t.pnl; }, 0));
    const avgWin = wins.length > 0 ? grossProfit / wins.length : 0;
    const avgLoss = losses.length > 0 ? grossLoss / losses.length : 0;
    const avgWinPct = (avgWin / initialCap) * 100;
    const avgLossPct = (avgLoss / initialCap) * 100;

    const payoff = avgLoss > 0 ? (avgWin / avgLoss) : (avgWin > 0 ? 999 : 0);
    const profitFactor = grossLoss > 0 ? (grossProfit / grossLoss) : (grossProfit > 0 ? 999 : 0);
    const expectancyMoney = ((winRatePct / 100) * avgWin) - ((lossRatePct / 100) * avgLoss);
    const expectancyPct = (expectancyMoney / initialCap) * 100;

    let runningEquity = initialCap;
    let peakEquity = initialCap;
    let maxDrawdownPct = 0;
    let totalCosts = 0;

    const tradesRows = tradesChronological.map(function(t, index) {
        totalCosts += t.costs;
        const netImpact = (typeof t.balanceImpact === 'number') ? t.balanceImpact : t.pnl;
        runningEquity += netImpact;
        if (runningEquity > peakEquity) peakEquity = runningEquity;
        const currentDDPct = peakEquity > 0 ? ((peakEquity - runningEquity) / peakEquity) * 100 : 0;
        if (currentDDPct > maxDrawdownPct) maxDrawdownPct = currentDDPct;

        const tradeReturnPct = (netImpact / initialCap) * 100;
        const accReturnPct = ((runningEquity - initialCap) / initialCap) * 100;

        return [
            index + 1,
            t.date,
            t.second,
            t.ticker,
            t.side,
            t.qty,
            Number(t.price.toFixed(2)),
            Number(t.costs.toFixed(2)),
            Number(netImpact.toFixed(2)),
            tradeReturnPct.toFixed(3).replace('.', ',') + '%',
            accReturnPct.toFixed(3).replace('.', ',') + '%',
            '-' + currentDDPct.toFixed(3).replace('.', ',') + '%',
            Number(runningEquity.toFixed(2))
        ];
    });

    const costsImpactPct = (totalCosts / initialCap) * 100;
    let diagnosis = 'INSUFICIENTE PARA AVALIAR (Faça ao menos 30 trades encerrados no Day Trade)';
    if (totalClosed >= 30) {
        if (profitFactor >= 1.5 && maxDrawdownPct <= 10 && expectancyPct > 0) {
            diagnosis = 'CONSISTENTE PARA DAY TRADE: Boa relação risco/retorno e drawdown controlado.';
        } else if (expectancyPct > 0 && maxDrawdownPct > 10) {
            diagnosis = 'ALERTA DE ALAVANCAGEM: Estratégia lucrativa, mas Drawdown (%) acima de 10%. Reduza o lote.';
        } else {
            diagnosis = 'INCONSISTENTE: Expectativa matemática negativa após taxas B3. Evite operar demais.';
        }
    }

    const summaryRows = [
        ['Indicador de Performance', 'Valor / Porcentagem'],
        ['Modalidade / Ativo', 'Day Trade (' + state.timeframeMinutes + 'm) - ' + state.ticker],
        ['Capital Inicial (Banca R$)', Number(initialCap.toFixed(2))],
        ['Patrimônio Líquido Final (R$)', Number(currentEquity.toFixed(2))],
        ['Retorno Total sobre Banca (ROI %)', roiPct.toFixed(2).replace('.', ',') + '%'],
        ['Drawdown Máximo (%) - Risco de Ruína', '-' + maxDrawdownPct.toFixed(2).replace('.', ',') + '%'],
        ['Total de Ordens Executadas', tradesChronological.length],
        ['Total de Trades Encerrados', totalClosed],
        ['Taxa de Acerto (Win Rate %)', winRatePct.toFixed(2).replace('.', ',') + '%'],
        ['Taxa de Erro (Loss Rate %)', lossRatePct.toFixed(2).replace('.', ',') + '%'],
        ['Ganho Médio por Acerto (% da Banca)', '+' + avgWinPct.toFixed(3).replace('.', ',') + '%'],
        ['Perda Média por Erro (% da Banca)', '-' + avgLossPct.toFixed(3).replace('.', ',') + '%'],
        ['Payoff (Ganho Médio / Perda Média)', Number(payoff.toFixed(2))],
        ['Fator de Lucro (Profit Factor)', Number(profitFactor.toFixed(2))],
        ['Expectativa Matemática por Trade (%)', expectancyPct.toFixed(3).replace('.', ',') + '%'],
        ['Impacto de Taxas B3 + Slippage (% Banca)', costsImpactPct.toFixed(3).replace('.', ',') + '%'],
        ['Diagnóstico Quantitativo Day Trade', diagnosis]
    ];

    const headers2 = [
        'Nº Ordem', 'Data / Hora', 'Tempo Candle', 'Ativo', 'Operação',
        'Quantidade', 'Preço Execução', 'Custos (Taxas+Slippage)',
        'Resultado Líquido (R$)', 'Retorno na Ordem (%)',
        'Rentabilidade Acumulada (%)', 'Drawdown Atual (%)', 'Patrimônio Pós-Ordem (R$)'
    ];

    const today = getLocalTodayISO();

    if (typeof XLSX !== 'undefined') {
        const wb = XLSX.utils.book_new();
        const ws1 = XLSX.utils.aoa_to_sheet(summaryRows);
        ws1['!cols'] = [{ wch: 42 }, { wch: 75 }];
        XLSX.utils.book_append_sheet(wb, ws1, 'Resumo Performance');

        const ws2 = XLSX.utils.aoa_to_sheet([headers2].concat(tradesRows));
        ws2['!cols'] = Array(13).fill({ wch: 20 });
        XLSX.utils.book_append_sheet(wb, ws2, 'Historico Operacoes');

        XLSX.writeFile(wb, 'Relatorio_DayTrade_' + state.ticker + '_' + state.timeframeMinutes + 'm_' + today + '.xlsx');
        showToast('Relatório Excel (.xlsx) gerado com sucesso!');
        return;
    }

    const summaryHtml = summaryRows.slice(1).map(function(r) {
        return '<tr><td style="font-weight:bold;background:#f4f6f9;">' + escapeHTML(r[0]) + '</td><td>' + escapeHTML(r[1]) + '</td></tr>';
    }).join('');

    const ordersHtml = tradesRows.map(function(r) {
        const pnlColor = r[8] > 0 ? '#008000' : (r[8] < 0 ? '#cc0000' : '#333333');
        return '<tr>' +
            '<td>' + r[0] + '</td><td>' + escapeHTML(r[1]) + '</td><td>' + escapeHTML(r[2]) + '</td><td>' + escapeHTML(r[3]) + '</td>' +
            '<td>' + escapeHTML(r[4]) + '</td><td>' + r[5] + '</td><td>' + String(r[6]).replace('.', ',') + '</td>' +
            '<td>' + String(r[7]).replace('.', ',') + '</td>' +
            '<td style="color:' + pnlColor + ';font-weight:bold;">' + String(r[8]).replace('.', ',') + '</td>' +
            '<td style="color:' + pnlColor + ';">' + r[9] + '</td><td>' + r[10] + '</td>' +
            '<td style="color:#cc0000;">' + r[11] + '</td><td>' + String(r[12]).replace('.', ',') + '</td>' +
            '</tr>';
    }).join('');

    const excelHtml =
        '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">' +
        '<head><meta charset="UTF-8"><style>table{border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px;}th,td{border:1px solid #999;padding:6px 10px;}</style></head><body>' +
        '<h2>1. Resumo de Performance Day Trade (' + state.timeframeMinutes + 'm) - ' + escapeHTML(state.ticker) + '</h2>' +
        '<table><tr style="background:#1e2433;color:#fff;"><th>Indicador de Performance</th><th>Valor / Porcentagem</th></tr>' + summaryHtml + '</table><br><br>' +
        '<h2>2. Histórico Detalhado de Operações Day Trade (' + state.timeframeMinutes + 'm)</h2>' +
        '<table><tr style="background:#1e2433;color:#fff;">' + headers2.map(function(h) { return '<th>' + h + '</th>'; }).join('') + '</tr>' + ordersHtml + '</table></body></html>';

    const blob = new Blob(['\ufeff', excelHtml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Relatorio_DayTrade_' + state.ticker + '_' + state.timeframeMinutes + 'm_' + today + '.xls';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Relatório Excel gerado com sucesso!');
}

document.addEventListener('DOMContentLoaded', function() {
    loadDataset(generatePresetData('PETR4_2024'));
    setupCanvasInteractions();

    document.getElementById('btnPlayPause').addEventListener('click', togglePlayPause);
    document.getElementById('btnStep').addEventListener('click', function() { pauseSimulation(); stepOneSecond(false); });
    document.getElementById('btnNextCandle').addEventListener('click', function() { pauseSimulation(); stepFullCandle(); });

    const reloadCurrentSelection = function() {
        const val = document.getElementById('presetSelect').value;
        if (val.indexOf('UPLOADED_') === 0) {
            const tk = val.replace('UPLOADED_', '');
            if (loadedDatasetsByTicker[tk]) {
                loadDataset(loadedDatasetsByTicker[tk]);
                return;
            }
        }
        loadDataset(generatePresetData(val));
    };

    document.getElementById('btnReset').addEventListener('click', reloadCurrentSelection);
    const capSelect = document.getElementById('capitalSelect');
    if (capSelect) capSelect.addEventListener('change', reloadCurrentSelection);
    document.getElementById('btnExportExcel').addEventListener('click', generateQuantReportExcel);

    document.querySelectorAll('.speed-btn[data-speed]').forEach(function(btn) {
        btn.addEventListener('click', function() { setSpeed(parseInt(btn.dataset.speed, 10)); });
    });

    document.querySelectorAll('.tf-btn').forEach(function(btn) {
        btn.addEventListener('click', function() { setTimeframe(parseInt(btn.dataset.tf, 10)); });
    });

    document.getElementById('presetSelect').addEventListener('change', reloadCurrentSelection);

    document.getElementById('fileUpload').addEventListener('change', function(e) {
        const file = e.target.files[0];
        if (!file) return;

        const defaultTicker = file.name.split('.')[0].toUpperCase().replace(/[^A-Z0-9]/g, '').substring(0, 8) || 'ATIVO';
        const lowerName = file.name.toLowerCase();
        const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
        const reader = new FileReader();

        reader.onload = function(ev) {
            let datasets = null;

            if (isExcel) {
                if (typeof XLSX === 'undefined') {
                    showToast('Biblioteca Excel não carregada. Verifique sua conexão com a internet ou salve a planilha como CSV.', 'error');
                    return;
                }
                try {
                    const workbook = XLSX.read(ev.target.result, { type: 'array' });
                    const allDatasets = {};

                    workbook.SheetNames.forEach(function(sheetName) {
                        const sheet = workbook.Sheets[sheetName];
                        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false });
                        const sheetTicker = sheetName.toUpperCase().replace(/[^A-Z0-9]/g, '').substring(0, 8) || defaultTicker;
                        const parsedSheet = parseRowsToDatasets(rows, sheetTicker);
                        if (parsedSheet) {
                            Object.assign(allDatasets, parsedSheet);
                        }
                    });

                    if (Object.keys(allDatasets).length > 0) datasets = allDatasets;
                } catch (err) {
                    console.error(err);
                }
            } else {
                const content = ev.target.result;
                datasets = parseCotahistB3(content);
                if (!datasets) {
                    const lines = content
                        .split('\n')
                        .map(function(l) { return l.replace(/\r/g, ''); })
                        .filter(function(l) { return l.trim().length > 0; });
                    const sep = lines[0] && lines[0].indexOf(';') !== -1 ? ';' : ',';
                    const rows = lines.map(function(l) {
                        return l.split(sep).map(function(c) { return c.trim().replace(/"/g, ''); });
                    });
                    datasets = parseRowsToDatasets(rows, defaultTicker);
                }
            }

            if (datasets && Object.keys(datasets).length > 0) {
                populateTickerDropdown(datasets);
            } else {
                showToast('Formato inválido. Verifique se a planilha possui colunas de Ativo, Data, Abertura, Máxima, Mínima e Fechamento.', 'error');
            }
        };

        if (isExcel) {
            reader.readAsArrayBuffer(file);
        } else {
            reader.readAsText(file, 'ISO-8859-1');
        }
        e.target.value = '';
    });

    document.getElementById('btnAddSupport').addEventListener('click', function() { setDrawingMode('support'); });
    document.getElementById('btnAddStopLoss').addEventListener('click', function() { setDrawingMode('stoploss'); });

    const btnBuyLim = document.getElementById('btnAddBuyLimit');
    if (btnBuyLim) btnBuyLim.addEventListener('click', function() { setDrawingMode('buylimit'); });

    const btnSellLim = document.getElementById('btnAddSellLimit');
    if (btnSellLim) btnSellLim.addEventListener('click', function() { setDrawingMode('selllimit'); });

    document.getElementById('btnClearLines').addEventListener('click', function() {
        state.horizontalLines = [];
        state.hoveredLineIndex = -1;
        setDrawingMode(null);
        drawChart();
        showToast('Todas as linhas horizontais foram removidas.');
    });

    document.getElementById('btnResetZoom').addEventListener('click', function() {
        state.visibleSlots = 30;
        state.verticalScale = 1.0;
        state.panOffset = 0;
        state.pricePanOffset = 0;
        drawChart();
        showToast('Zoom e posição do gráfico centralizados.');
    });

    document.querySelectorAll('.qty-btn').forEach(function(btn) {
        btn.addEventListener('click', function() {
            document.getElementById('orderQty').value = btn.dataset.qty;
            updateUI();
        });
    });

    document.getElementById('orderQty').addEventListener('input', updateUI);

    document.getElementById('btnBuy').addEventListener('click', function() {
        const qty = parseInt(document.getElementById('orderQty').value, 10);
        executeOrder('BUY', qty);
    });

    document.getElementById('btnSell').addEventListener('click', function() {
        const qty = parseInt(document.getElementById('orderQty').value, 10);
        executeOrder('SELL', qty);
    });

    document.getElementById('btnClosePos').addEventListener('click', function() { closePosition(); });

    window.addEventListener('resize', drawChart);
});
