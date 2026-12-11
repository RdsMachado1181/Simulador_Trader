// =========================================================================
// B3 QUANT ARENA PRO - MOTOR DE SIMULAÇÃO REALISTA (PADRÃO BRASIL R\$)
// =========================================================================

const REAL_ACCOUNT_RULES = {
    currencySymbol: 'R\$',
    maxLeverage: 20,             // Alavancagem realista B3 Day Trade (20x)
    maxNotionalExposure: 100000, // Teto máximo de exposição por posição: R\$ 100.000,00
    maxOrderQty: 10000           // Máximo de ações por ordem
};

const state = {
    ticker: 'PETR4',
    marketLabel: 'Tendência & Volatilidade',
    timeframeMinutes: 1,
    initialCapital: 1000.00,
    balance: 1000.00,
    realizedPnl: 0.00,
    dailyLossBlocked: false,
    position: {
        side: null, // 'LONG' ou 'SHORT'
        qty: 0,
        avgPrice: 0,
        marginUsed: 0
    },
    baseCandles: [],
    candles: [],
    currentIndex: 0,
    currentSecond: 0,
    activeCandle: null,
    lastPrice: 0,
    bidPrice: 0,
    askPrice: 0,
    isPlaying: false,
    speedMs: 1000,
    timerId: null,
    ema9: [],
    vwap: [],
    bbUpper: [],
    bbLower: [],
    tradeHistory: [],
    // Controles de Zoom & Pan Livre
    visibleCandles: 55,
    viewOffset: 0,
    yScale: 1.0,
    yPan: 0.0,
    isDraggingChart: false,
    dragStartX: 0,
    dragStartY: 0,
    dragStartOffset: 0,
    dragStartYPan: 0,
    // Ferramenta de Linhas Numeradas & OCO
    drawingMode: null,
    horizontalLines: [],
    nextLineNumber: 1,
    hoveredLineIndex: -1,
    draggingLineIndex: -1,
    lastChartMetrics: null,
    mouseX: -1,
    mouseY: -1
};

const canvas = document.getElementById('marketCanvas');
const ctx = canvas.getContext('2d');

// =========================================================================
// 1. FORMATAÇÃO EM REAIS (PADRÃO BRASIL)
// =========================================================================
function formatMoney(val) {
    if (isNaN(val) || val === null) val = 0;
    const abs = Math.abs(val);
    const formatted = abs.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    return (val < -0.0001 ? '-' : '') + 'R\$ ' + formatted;
}

function formatNum(val) {
    if (isNaN(val) || val === null) val = 0;
    return Number(val).toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function formatQty(val) {
    return Math.round(val).toLocaleString('pt-BR');
}

function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    if (type === 'error') toast.style.borderLeftColor = '#ff3d57';
    if (type === 'success') toast.style.borderLeftColor = '#00c853';
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.3s';
        setTimeout(() => toast.remove(), 300);
    }, 3800);
}

// =========================================================================
// 2. AGRUPAMENTO DE TEMPO GRÁFICO (1m, 5m e 15m)
// =========================================================================
function getSecondsPerCandle() {
    return state.timeframeMinutes * 60;
}

function buildTimeframeCandles(base1mCandles, tfMinutes) {
    if (!base1mCandles || base1mCandles.length === 0) return [];
    if (tfMinutes === 1) {
        return base1mCandles.map(c => ({ ...c }));
    }

    const grouped = [];
    for (let i = 0; i < base1mCandles.length; i += tfMinutes) {
        const chunk = base1mCandles.slice(i, i + tfMinutes);
        if (chunk.length === 0) continue;
        grouped.push({
            date: chunk[0].date,
            open: chunk[0].open,
            high: Math.max(...chunk.map(item => item.high)),
            low: Math.min(...chunk.map(item => item.low)),
            close: chunk[chunk.length - 1].close,
            volume: chunk.reduce((acc, item) => acc + (item.volume || 15000), 0)
        });
    }
    return grouped;
}

// =========================================================================
// 3. CENÁRIOS REALISTAS DA B3 EM REAIS (R\$)
// =========================================================================
function generatePresetData(presetKey) {
    const presets = {
        PETR4_2024: { ticker: 'PETR4', label: 'Tendência & Volatilidade', start: 36.80, drift: 0.00018, vol: 0.0038, shockAt: -1 },
        VALE3_2020: { ticker: 'VALE3', label: 'Choque de Mercado', start: 61.50, drift: -0.00010, vol: 0.0045, shockAt: 75 },
        BOVA11_VOL: { ticker: 'BOVA11', label: 'Alta Liquidez Índice', start: 124.20, drift: 0.00012, vol: 0.0032, shockAt: -1 },
        MGLU3_BEAR: { ticker: 'MGLU3', label: 'Mercado de Baixa / Short', start: 11.40, drift: -0.00045, vol: 0.0075, shockAt: -1 }
    };

    const cfg = presets[presetKey] || presets.PETR4_2024;
    const candles = [];
    let price = cfg.start;
    let baseDate = new Date(2024, 4, 15, 10, 0);

    for (let i = 0; i < 900; i++) {
        let localDrift = cfg.drift;
        let localVol = cfg.vol;

        if (cfg.shockAt > 0 && i >= cfg.shockAt && i <= cfg.shockAt + 25) {
            localDrift = -0.0042;
            localVol = 0.011;
        }

        const u1 = Math.random() || 0.0001;
        const u2 = Math.random();
        const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);

        const open = price;
        const changePct = localDrift + localVol * z;
        const close = Math.max(0.50, open * (1 + changePct));

        const wickUp = Math.abs(Math.random() * localVol * open * 1.15);
        const wickDown = Math.abs(Math.random() * localVol * open * 1.15);

        const high = Math.max(open, close) + wickUp;
        const low = Math.max(0.50, Math.min(open, close) - wickDown);
        const volume = Math.floor(15000 + Math.abs(z) * 45000 + Math.random() * 25000);

        const dStr = baseDate.toLocaleDateString('pt-BR') + ' ' +
                     baseDate.toTimeString().slice(0, 5);

        candles.push({
            date: dStr,
            open: Number(open.toFixed(2)),
            high: Number(high.toFixed(2)),
            low: Number(low.toFixed(2)),
            close: Number(close.toFixed(2)),
            volume: volume
        });

        price = close;
        baseDate = new Date(baseDate.getTime() + 60000);
        if (baseDate.getHours() >= 17) {
            baseDate.setDate(baseDate.getDate() + 1);
            baseDate.setHours(10, 0, 0, 0);
        }
    }

    return { ticker: cfg.ticker, label: cfg.label, candles };
}

// =========================================================================
// 4. LEITOR DE ARQUIVOS B3 (COTAHIST) E EXCEL / CSV
// =========================================================================
function parseB3Cotahist(textContent, fileName) {
    const lines = textContent.split(\(/\r\)?\n/);
    const byTicker = {};

    for (let line of lines) {
        if (line.length < 130) continue;
        const tipreg = line.substring(0, 2);
        if (tipreg !== '01') continue;

        const tpmerc = line.substring(24, 27).trim();
        if (tpmerc !== '010') continue;

        const codneg = line.substring(12, 24).trim();
        const dateRaw = line.substring(2, 10);
        const preabe = parseInt(line.substring(56, 69), 10) / 100;
        const premax = parseInt(line.substring(69, 82), 10) / 100;
        const premin = parseInt(line.substring(82, 95), 10) / 100;
        const preult = parseInt(line.substring(108, 121), 10) / 100;
        const quatot = line.length >= 170 ? parseInt(line.substring(152, 170), 10) : 25000;

        if (!codneg || isNaN(preult) || preult <= 0) continue;

        const formattedDate = dateRaw.slice(6, 8) + '/' + dateRaw.slice(4, 6) + '/' + dateRaw.slice(0, 4);

        if (!byTicker[codneg]) byTicker[codneg] = [];
        byTicker[codneg].push({
            date: formattedDate,
            open: preabe || preult,
            high: premax || preult,
            low: premin || preult,
            close: preult,
            volume: isNaN(quatot) ? 25000 : quatot
        });
    }

    let bestTicker = null;
    let maxLen = 0;
    for (const [tk, arr] of Object.entries(byTicker)) {
        if (arr.length > maxLen) {
            maxLen = arr.length;
            bestTicker = tk;
        }
    }

    if (!bestTicker || maxLen < 5) {
        throw new Error('Nenhum ativo com histórico suficiente encontrado no arquivo B3.');
    }

    return {
        ticker: bestTicker,
        label: 'Histórico B3 (' + fileName + ')',
        candles: byTicker[bestTicker]
    };
}

function handleFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const fileName = file.name;
    const reader = new FileReader();

    if (fileName.toLowerCase().endsWith('.txt')) {
        reader.onload = function(e) {
            try {
                const parsed = parseB3Cotahist(e.target.result, fileName);
                loadMarketDataset(parsed.ticker, parsed.label, parsed.candles);
                showToast('Arquivo B3 carregado: ' + parsed.ticker + ' (' + parsed.candles.length + ' pregões)', 'success');
            } catch (err) {
                showToast('Erro ao ler arquivo TXT da B3: ' + err.message, 'error');
            }
        };
        reader.readAsText(file, 'ISO-8859-1');
    } else {
        reader.onload = function(e) {
            try {
                if (typeof XLSX === 'undefined') {
                    throw new Error('Biblioteca Excel ainda carregando. Aguarde 2 segundos.');
                }
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
                const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: null });

                if (!rows || rows.length < 5) {
                    throw new Error('A planilha precisa ter pelo menos 5 linhas de dados.');
                }

                const candles = [];
                for (let i = 0; i < rows.length; i++) {
                    const r = rows[i];
                    const keys = Object.keys(r);
                    const getCol = (candidates) => {
                        for (let k of keys) {
                            const kl = k.toLowerCase().trim();
                            if (candidates.some(c => kl.includes(c))) return r[k];
                        }
                        return null;
                    };

                    const rawDate = getCol(['data', 'date', 'time', 'hora', 'pregao']);
                    const open = parseFloat(String(getCol(['abertura', 'open', 'preabe'])).replace(',', '.'));
                    const high = parseFloat(String(getCol(['max', 'high', 'premax'])).replace(',', '.'));
                    const low = parseFloat(String(getCol(['min', 'low', 'premin'])).replace(',', '.'));
                    const close = parseFloat(String(getCol(['fech', 'close', 'ult', 'preco', 'price'])).replace(',', '.'));
                    const vol = parseFloat(String(getCol(['vol', 'quant', 'quatot'])).replace(',', '.'));

                    if (!isNaN(close) && close > 0) {
                        candles.push({
                            date: rawDate ? String(rawDate) : 'Barra ' + (i + 1),
                            open: !isNaN(open) && open > 0 ? open : close,
                            high: !isNaN(high) && high > 0 ? high : close,
                            low: !isNaN(low) && low > 0 ? low : close,
                            close: close,
                            volume: !isNaN(vol) && vol > 0 ? vol : 20000
                        });
                    }
                }

                if (candles.length < 5) {
                    throw new Error('Colunas OHLC (Abertura, Máxima, Mínima, Fechamento) não identificadas.');
                }

                const cleanTicker = fileName.split('.')[0].toUpperCase().slice(0, 10);
                loadMarketDataset(cleanTicker, 'Planilha (' + fileName + ')', candles);
                showToast('Planilha carregada: ' + cleanTicker + ' (' + candles.length + ' candles)', 'success');
            } catch (err) {
                showToast('Falha ao importar planilha: ' + err.message, 'error');
            }
        };
        reader.readAsArrayBuffer(file);
    }
    event.target.value = '';
}

// =========================================================================
// 5. MOTOR SEGUNDO A SEGUNDO E INDICADORES (MME 9, VWAP, BOLLINGER)
// =========================================================================
function computeIntradayPrice(targetCandle, sec, totalSec) {
    if (!targetCandle) return 0;
    const progress = Math.min(1, Math.max(0, sec / totalSec));
    if (progress >= 1) return targetCandle.close;

    const { open, high, low, close } = targetCandle;
    const isBull = close >= open;
    let basePathPrice;

    if (isBull) {
        if (progress < 0.25) {
            basePathPrice = open + (low - open) * (progress / 0.25);
        } else if (progress < 0.75) {
            basePathPrice = low + (high - low) * ((progress - 0.25) / 0.50);
        } else {
            basePathPrice = high + (close - high) * ((progress - 0.75) / 0.25);
        }
    } else {
        if (progress < 0.25) {
            basePathPrice = open + (high - open) * (progress / 0.25);
        } else if (progress < 0.75) {
            basePathPrice = high + (low - high) * ((progress - 0.25) / 0.50);
        } else {
            basePathPrice = low + (close - low) * ((progress - 0.75) / 0.25);
        }
    }

    const range = high - low;
    const microWave = Math.sin(sec * 0.9) * range * 0.04;
    const clamped = Math.min(high, Math.max(low, basePathPrice + microWave));
    return Number(clamped.toFixed(2));
}

function initActiveCandle() {
    const target = state.candles[state.currentIndex];
    if (!target) return;
    state.currentSecond = 0;
    state.activeCandle = {
        date: target.date,
        open: target.open,
        high: target.open,
        low: target.open,
        close: target.open,
        volume: Math.max(100, Math.floor((target.volume || 20000) * 0.05))
    };
    updateMarketPrice(target.open);
}

function stepOneSecond() {
    if (state.currentIndex >= state.candles.length) {
        pauseSimulation();
        showToast('Fim dos dados históricos do pregão!', 'info');
        return;
    }

    const target = state.candles[state.currentIndex];
    const totalSec = getSecondsPerCandle();
    state.currentSecond++;

    if (state.currentSecond >= totalSec) {
        state.activeCandle = { ...target };
        checkExtremeWickTriggers(target);

        updateMarketPrice(target.close);
        checkAllLineTriggers();

        state.currentIndex++;
        if (state.viewOffset > 0) state.viewOffset++;

        if (state.currentIndex < state.candles.length) {
            initActiveCandle();
        } else {
            pauseSimulation();
            showToast('Fim da série histórica alcançado!', 'info');
        }
    } else {
        const tickPrice = computeIntradayPrice(target, state.currentSecond, totalSec);
        state.activeCandle.close = tickPrice;
        if (tickPrice > state.activeCandle.high) state.activeCandle.high = tickPrice;
        if (tickPrice < state.activeCandle.low) state.activeCandle.low = tickPrice;
        state.activeCandle.volume = Math.floor((target.volume || 20000) * (state.currentSecond / totalSec));
        updateMarketPrice(tickPrice);
        checkAllLineTriggers();
    }

    recalculateIndicators();
    checkRiskAndDailyLoss();
    updateUI();
    drawChart();
}

function forceCloseCandle() {
    if (state.currentIndex >= state.candles.length) return;
    const totalSec = getSecondsPerCandle();
    state.currentSecond = totalSec - 1;
    stepOneSecond();
}

function updateMarketPrice(price) {
    state.lastPrice = Number(price.toFixed(2));
    const spread = Math.max(0.01, Number((state.lastPrice * 0.0003).toFixed(2)));
    state.bidPrice = Number(Math.max(0.01, state.lastPrice - spread / 2).toFixed(2));
    state.askPrice = Number((state.bidPrice + spread).toFixed(2));
}

function recalculateIndicators() {
    const series = state.candles.slice(0, state.currentIndex);
    if (state.activeCandle && state.currentIndex < state.candles.length) {
        series.push(state.activeCandle);
    }

    const closes = series.map(c => c.close);
    state.ema9 = [];
    state.vwap = [];
    let cumPV = 0;
    let cumVol = 0;

    const k = 2 / (9 + 1);
    for (let i = 0; i < series.length; i++) {
        const c = series[i];
        if (i === 0) state.ema9.push(c.close);
        else state.ema9.push(c.close * k + state.ema9[i - 1] * (1 - k));

        const typicalPrice = (c.high + c.low + c.close) / 3;
        const vol = c.volume || 10000;
        cumPV += typicalPrice * vol;
        cumVol += vol;
        state.vwap.push(cumVol > 0 ? cumPV / cumVol : c.close);
    }

    state.bbUpper = [];
    state.bbLower = [];
    const period = 20;
    for (let i = 0; i < closes.length; i++) {
        if (i < period - 1) {
            state.bbUpper.push(null);
            state.bbLower.push(null);
        } else {
            const slice = closes.slice(i - period + 1, i + 1);
            const mean = slice.reduce((a, b) => a + b, 0) / period;
            const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period;
            const stdDev = Math.sqrt(variance);
            state.bbUpper.push(mean + 2 * stdDev);
            state.bbLower.push(mean - 2 * stdDev);
        }
    }
}

// =========================================================================
// 6. FERRAMENTAS DE LINHAS NUMERADAS, OCO E BREAKEVEN
// =========================================================================
function setDrawingMode(mode) {
    state.drawingMode = (state.drawingMode === mode) ? null : mode;
    updateDrawingButtonsUI();
}

function updateDrawingButtonsUI() {
    const btnSup = document.getElementById('btnAddSupport');
    const btnStop = document.getElementById('btnAddStopLoss');
    const btnBuyLim = document.getElementById('btnAddBuyLimit');
    const btnSellLim = document.getElementById('btnAddSellLimit');
    const hint = document.getElementById('uiDrawHint');

    if (btnSup) btnSup.classList.toggle('active', state.drawingMode === 'support');
    if (btnStop) btnStop.classList.toggle('active', state.drawingMode === 'stoploss');
    if (btnBuyLim) btnBuyLim.classList.toggle('active', state.drawingMode === 'buylimit');
    if (btnSellLim) btnSellLim.classList.toggle('active', state.drawingMode === 'selllimit');

    const qty = parseInt(document.getElementById('orderQty').value, 10) || 100;

    if (state.drawingMode === 'support') {
        canvas.classList.add('drawing-mode');
        hint.classList.add('active-mode');
        hint.textContent = 'MODO SUPORTE: Clique no gráfico para marcar suporte visual.';
    } else if (state.drawingMode === 'stoploss') {
        canvas.classList.add('drawing-mode');
        hint.classList.add('active-mode');
        hint.textContent = 'MODO STOP LOSS: Clique no gráfico para posicionar Stop Loss automático.';
    } else if (state.drawingMode === 'buylimit') {
        canvas.classList.add('drawing-mode');
        hint.classList.add('active-mode');
        hint.textContent = 'MODO COMPRA LIMITE (#' + state.nextLineNumber + ' | ' + formatQty(qty) + ' ações): Clique ABAIXO do preço para comprar no ponto exato.';
    } else if (state.drawingMode === 'selllimit') {
        canvas.classList.add('drawing-mode');
        hint.classList.add('active-mode');
        hint.textContent = 'MODO VENDA LIMITE (#' + state.nextLineNumber + ' | ' + formatQty(qty) + ' ações): Clique ACIMA do preço para vender no ponto exato.';
    } else {
        canvas.classList.remove('drawing-mode');
        hint.classList.remove('active-mode');
        hint.textContent = 'Scroll: Zoom | Shift + Scroll: Zoom vertical | Arrastar: Mover gráfico/linhas | 2x Clique na linha: Apagar | Teclas: [Z] Zerar, [C] Cancelar ordens';
    }
}

function getLineRoleDescription(line) {
    if (line.isOcoTarget) return 'Alvo OCO';
    const pos = state.position;
    if (line.type === 'buylimit') {
        if (!pos.side) return 'Abre Long';
        if (pos.side === 'LONG') return 'Compra+ PM';
        return line.qty >= pos.qty ? 'Zera Short' : 'Saída Parcial';
    }
    if (line.type === 'selllimit') {
        if (!pos.side) return 'Abre Short';
        if (pos.side === 'SHORT') return 'Venda+ PM';
        return line.qty >= pos.qty ? 'Zera Long' : 'Saída Parcial';
    }
    return '';
}

function spawnOcoBracket(side, qty, entryPrice) {
    const ocoCheck = document.getElementById('ocoEnabled');
    if (!ocoCheck || !ocoCheck.checked) return;

    const gainOffset = Math.max(0.01, parseFloat(document.getElementById('ocoGain').value) || 0.30);
    const lossOffset = Math.max(0.01, parseFloat(document.getElementById('ocoLoss').value) || 0.15);

    // Remove ordens OCO antigas antes de criar o novo par
    state.horizontalLines = state.horizontalLines.filter(l => !l.isOco);

    if (side === 'LONG') {
        const targetPrice = Number((entryPrice + gainOffset).toFixed(2));
        const stopPrice = Number(Math.max(0.01, entryPrice - lossOffset).toFixed(2));

        state.horizontalLines.push({
            id: state.nextLineNumber++,
            type: 'selllimit',
            price: targetPrice,
            qty: qty,
            isOco: true,
            isOcoTarget: true
        });
        state.horizontalLines.push({
            id: state.nextLineNumber++,
            type: 'stoploss',
            price: stopPrice,
            qty: qty,
            isOco: true
        });
        showToast('🔗 OCO Ativada: Alvo ' + formatMoney(targetPrice) + ' | Stop ' + formatMoney(stopPrice), 'info');
    } else if (side === 'SHORT') {
        const targetPrice = Number(Math.max(0.01, entryPrice - gainOffset).toFixed(2));
        const stopPrice = Number((entryPrice + lossOffset).toFixed(2));

        state.horizontalLines.push({
            id: state.nextLineNumber++,
            type: 'buylimit',
            price: targetPrice,
            qty: qty,
            isOco: true,
            isOcoTarget: true
        });
        state.horizontalLines.push({
            id: state.nextLineNumber++,
            type: 'stoploss',
            price: stopPrice,
            qty: qty,
            isOco: true
        });
        showToast('🔗 OCO Ativada: Alvo ' + formatMoney(targetPrice) + ' | Stop ' + formatMoney(stopPrice), 'info');
    }
}

function moveStopToBreakeven() {
    if (!state.position.side || state.position.qty <= 0) return;
const avg = state.position.avgPrice;
if (state.position.side === 'LONG' && state.bidPrice <= avg) {
showToast('Preço atual precisa estar ACIMA do preço médio (' + formatMoney(avg) + ') para acionar Breakeven.', 'error');
return;
}
if (state.position.side === 'SHORT' && state.askPrice >= avg) {
showToast('Preço atual precisa estar ABAIXO do preço médio (' + formatMoney(avg) + ') para acionar Breakeven.', 'error');
return;
}
const existingStop = state.horizontalLines.find(l => l.type === 'stoploss');
if (existingStop) {
existingStop.price = avg;
} else {
state.horizontalLines.push({
id: state.nextLineNumber++,
type: 'stoploss',
price: avg,
qty: state.position.qty
});
}
showToast('🛡️ Breakeven ativado! Stop Loss protegido em ' + formatMoney(avg) + '.', 'success');
drawChart();
}
function checkExtremeWickTriggers(candle) {
if (state.position.side === 'LONG') {
updateMarketPrice(candle.low);
checkStopLossLines();
checkLimitOrders();
updateMarketPrice(candle.high);
checkLimitOrders();
} else if (state.position.side === 'SHORT') {
updateMarketPrice(candle.high);
checkStopLossLines();
checkLimitOrders();
updateMarketPrice(candle.low);
checkLimitOrders();
} else {
updateMarketPrice(candle.low);
checkLimitOrders();
updateMarketPrice(candle.high);
checkLimitOrders();
}
}
function checkAllLineTriggers() {
checkStopLossLines();
checkLimitOrders();
}
function checkStopLossLines() {
if (!state.position.side || state.position.qty <= 0 || state.horizontalLines.length === 0) return;
const side = state.position.side;
let triggeredLineIndex = -1;
for (let i = 0; i < state.horizontalLines.length; i++) {
const line = state.horizontalLines[i];
if (line.type !== 'stoploss') continue;
if (side === 'LONG' && state.bidPrice <= line.price) {
    triggeredLineIndex = i;
    break;
}
if (side === 'SHORT' && state.askPrice >= line.price) {
    triggeredLineIndex = i;
    break;
}
}
if (triggeredLineIndex !== -1) {
const line = state.horizontalLines[triggeredLineIndex];
state.horizontalLines.splice(triggeredLineIndex, 1);
// Se era OCO, cancela o alvo oposto
if (line.isOco) {
state.horizontalLines = state.horizontalLines.filter(l => !l.isOco);
}
state.hoveredLineIndex = -1;
state.draggingLineIndex = -1;
showToast('🛑 STOP LOSS #' + line.id + ' ACIONADO em ' + formatMoney(line.price) + '!', 'error');
closeCurrentPosition('STOP #' + line.id, line.price);
}
}
function checkLimitOrders() {
if (state.horizontalLines.length === 0 || !state.activeCandle) return;
const triggeredCandidates = [];
for (let i = 0; i < state.horizontalLines.length; i++) {
const line = state.horizontalLines[i];
if (line.type === 'buylimit' && state.askPrice <= line.price) {
triggeredCandidates.push({ index: i, line, priority: -line.price });
} else if (line.type === 'selllimit' && state.bidPrice >= line.price) {
triggeredCandidates.push({ index: i, line, priority: line.price });
}
}
if (triggeredCandidates.length === 0) return;
triggeredCandidates.sort((a, b) => a.priority - b.priority);
const chosen = triggeredCandidates[0];
const line = chosen.line;
state.horizontalLines.splice(chosen.index, 1);
// Se era alvo OCO, cancela o Stop Loss par
if (line.isOco) {
state.horizontalLines = state.horizontalLines.filter(l => !l.isOco);
}
state.hoveredLineIndex = -1;
state.draggingLineIndex = -1;
const isBuy = line.type === 'buylimit';
const side = isBuy ? 'BUY' : 'SELL';
const shortTag = line.isOcoTarget
? ('ALVO OCO #' + line.id)
: (isBuy ? ('C.LIM #' + line.id) : ('V.LIM #' + line.id));
const orderQty = line.qty || 100;
// Executa EXATAMENTE no preço da linha marcada no gráfico (line.price)
const ok = executeOrder(side, orderQty, shortTag, null, 0, line.price);
if (ok) {
showToast(
'🎯 ' + (line.isOcoTarget ? 'ALVO OCO' : (isBuy ? 'COMPRA LIMITE' : 'VENDA LIMITE')) + ' #' + line.id + ' (' + formatQty(orderQty) + ' ações) executada em ' + formatMoney(line.price) + '!',
isBuy ? 'success' : 'error'
);
}
if (state.horizontalLines.some(l =>
(l.type === 'buylimit' && state.askPrice <= l.price) ||
(l.type === 'selllimit' && state.bidPrice >= l.price)
)) {
checkLimitOrders();
}
}
// =========================================================================
// 7. MOTOR DE ORDENS REALISTA B3 (ALAVANCAGEM 20x + TRAVA DE LOSS DIÁRIO)
// =========================================================================
function getOrderEstimate(qty) {
if (!qty || qty <= 0) return { volume: 0, fee: 0, slippageCost: 0, requiredMargin: 0 };
const refPrice = state.lastPrice || 10;
const volume = qty * refPrice;
const fee = volume * 0.00025;
const impactFactor = Math.min(0.003, (qty / 10000) * 0.0005);
const slippagePerShare = Number((refPrice * impactFactor).toFixed(2));
const slippageCost = slippagePerShare * qty;
const requiredMargin = volume / REAL_ACCOUNT_RULES.maxLeverage;
return { volume, fee, slippageCost, slippagePerShare, requiredMargin };
}
function getFloatingPnl() {
if (!state.position.side || state.position.qty === 0) return 0;
if (state.position.side === 'LONG') {
return (state.bidPrice - state.position.avgPrice) * state.position.qty;
} else {
return (state.position.avgPrice - state.askPrice) * state.position.qty;
}
}
function getCurrentEquity() {
return state.balance + state.position.marginUsed + getFloatingPnl();
}
function executeOrder(side, customQty = null, customLabel = null, overrideFee = null, overrideSlippage = null, exactPrice = null) {
const qtyInput = parseInt(document.getElementById('orderQty').value, 10);
const qty = customQty !== null ? customQty : qtyInput;
if (isNaN(qty) || qty <= 0) {
showToast('Informe uma quantidade válida.', 'error');
return false;
}
if (qty > REAL_ACCOUNT_RULES.maxOrderQty) {
showToast('Limite B3: Máximo de ' + formatQty(REAL_ACCOUNT_RULES.maxOrderQty) + ' ações por ordem.', 'error');
return false;
}
const currentPosSide = state.position.side;
const isOpeningOrIncreasing = !currentPosSide ||
(currentPosSide === 'LONG' && side === 'BUY') ||
(currentPosSide === 'SHORT' && side === 'SELL');
if (isOpeningOrIncreasing && state.dailyLossBlocked) {
showToast('🚫 Bloqueado pela Trava de Loss Diário! Clique em Resetar para novo pregão.', 'error');
return false;
}
const est = getOrderEstimate(qty);
const slippagePerShare = overrideSlippage !== null ? overrideSlippage : est.slippagePerShare;
let execPrice;
if (exactPrice !== null && exactPrice > 0) {
execPrice = Number(exactPrice.toFixed(2));
} else {
const rawExecPrice = side === 'BUY'
? state.askPrice + slippagePerShare
: Math.max(0.01, state.bidPrice - slippagePerShare);
execPrice = Number(rawExecPrice.toFixed(2));
}
const fee = overrideFee !== null ? overrideFee : Number((execPrice * qty * 0.00025).toFixed(2));
const timestamp = state.activeCandle ? state.activeCandle.date : '--:--';
const equityBeforeTrade = getCurrentEquity();
if (!currentPosSide) {
const notional = execPrice * qty;
if (notional > REAL_ACCOUNT_RULES.maxNotionalExposure) {
showToast('Exposição máxima permitida é de ' + formatMoney(REAL_ACCOUNT_RULES.maxNotionalExposure) + '.', 'error');
return false;
}
const marginNeeded = notional / REAL_ACCOUNT_RULES.maxLeverage;
if (marginNeeded + fee > state.balance) {
    showToast('Margem insuficiente! Necessário ' + formatMoney(marginNeeded + fee) + '.', 'error');
    return false;
}

const newSide = side === 'BUY' ? 'LONG' : 'SHORT';
state.balance -= (marginNeeded + fee);
state.realizedPnl -= fee;
state.position = {
    side: newSide,
    qty: qty,
    avgPrice: execPrice,
    marginUsed: marginNeeded
};

recordTrade(timestamp, customLabel || (side === 'BUY' ? 'COMPRA' : 'VENDA (Short)'), qty, execPrice, -fee, equityBeforeTrade, false);
if (!customLabel) {
    showToast((side === 'BUY' ? 'Compra' : 'Venda') + ' de ' + formatQty(qty) + ' ' + state.ticker + ' a ' + formatMoney(execPrice), side === 'BUY' ? 'success' : 'info');
}
spawnOcoBracket(newSide, qty, execPrice);
} else if ((currentPosSide === 'LONG' && side === 'BUY') || (currentPosSide === 'SHORT' && side === 'SELL')) {
const newTotalQty = state.position.qty + qty;
const newAvg = ((state.position.avgPrice * state.position.qty) + (execPrice * qty)) / newTotalQty;
const newTotalNotional = newAvg * newTotalQty;
if (newTotalNotional > REAL_ACCOUNT_RULES.maxNotionalExposure) {
    showToast('Posição total excede o teto de ' + formatMoney(REAL_ACCOUNT_RULES.maxNotionalExposure) + '.', 'error');
    return false;
}

const extraMargin = (execPrice * qty) / REAL_ACCOUNT_RULES.maxLeverage;
if (extraMargin + fee > state.balance) {
    showToast('Saldo livre insuficiente para aumentar posição.', 'error');
    return false;
}

state.balance -= (extraMargin + fee);
state.realizedPnl -= fee;
state.position.qty = newTotalQty;
state.position.avgPrice = Number(newAvg.toFixed(2));
state.position.marginUsed += extraMargin;

// Atualiza quantidade das ordens OCO caso existam
state.horizontalLines.forEach(l => {
    if (l.isOco) l.qty = newTotalQty;
});

recordTrade(timestamp, customLabel || (side === 'BUY' ? 'COMPRA (+PM)' : 'VENDA (+PM)'), qty, execPrice, -fee, equityBeforeTrade, false);
if (!customLabel) {
    showToast('Posição aumentada: ' + formatQty(newTotalQty) + ' ações | Novo Médio: ' + formatMoney(state.position.avgPrice), 'info');
}
} else {
const closingQty = Math.min(qty, state.position.qty);
const remainingQty = qty - closingQty;
const grossPnl = currentPosSide === 'LONG'
    ? (execPrice - state.position.avgPrice) * closingQty
    : (state.position.avgPrice - execPrice) * closingQty;

const proportionalMargin = state.position.marginUsed * (closingQty / state.position.qty);
const netTradePnl = grossPnl - fee;

state.balance += proportionalMargin + netTradePnl;
state.realizedPnl += netTradePnl;
state.position.qty -= closingQty;
state.position.marginUsed -= proportionalMargin;

const actionLabel = customLabel || (currentPosSide === 'LONG' ? 'VENDA (Fech.)' : 'COMPRA (Fech.)');
recordTrade(timestamp, actionLabel, closingQty, execPrice, netTradePnl, equityBeforeTrade, true);

if (state.position.qty === 0) {
    state.position = { side: null, qty: 0, avgPrice: 0, marginUsed: 0 };
    state.horizontalLines = state.horizontalLines.filter(l => l.type !== 'stoploss' && !l.isOco);
} else {
    state.horizontalLines.forEach(l => {
        if (l.isOco) l.qty = state.position.qty;
    });
}

if (!customLabel) {
    showToast(
        'Operação fechada: ' + (netTradePnl >= 0 ? '+' : '') + formatMoney(netTradePnl),
        netTradePnl >= 0 ? 'success' : 'error'
    );
}

if (remainingQty > 0) {
    updateUI();
    return executeOrder(side, remainingQty, 'INVERSÃO', null, 0, exactPrice);
}
}
updateUI();
drawChart();
return true;
}
function closeCurrentPosition(reason = 'ZERAGEM', exactPrice = null) {
if (!state.position.side || state.position.qty === 0) return;
const closeSide = state.position.side === 'LONG' ? 'SELL' : 'BUY';
executeOrder(closeSide, state.position.qty, reason, null, 0, exactPrice);
}
function checkRiskAndDailyLoss() {
const equity = getCurrentEquity();
const totalDayPnl = equity - state.initialCapital;
const maxLoss = Math.abs(parseFloat(document.getElementById('dailyLossLimit')?.value) || 200);
if (!state.dailyLossBlocked && totalDayPnl <= -maxLoss) {
state.dailyLossBlocked = true;
if (state.position.side) {
closeCurrentPosition('TRAVA LOSS');
}
showToast('🚨 TRAVA DE LOSS DIÁRIO ATINGIDA (-' + formatMoney(maxLoss) + ')! Novas entradas bloqueadas.', 'error');
}
if (state.position.side && equity <= state.position.marginUsed * 0.25) {
showToast('⚠️ STOP OUT B3! Margem atingiu nível crítico. Posição zerada!', 'error');
closeCurrentPosition('STOP OUT');
}
}
function getPerformanceStats() {
const closedTrades = state.tradeHistory.filter(t => t.isClosing);
if (closedTrades.length === 0) {
return { winRate: 0, profitFactor: 0, payoff: 0, totalClosed: 0 };
}
let wins = 0;
let grossWin = 0;
let grossLoss = 0;
let lossCount = 0;
for (let t of closedTrades) {
if (t.netPnl > 0) {
wins++;
grossWin += t.netPnl;
} else if (t.netPnl < 0) {
lossCount++;
grossLoss += Math.abs(t.netPnl);
}
}
const winRate = (wins / closedTrades.length) * 100;
const profitFactor = grossLoss > 0 ? (grossWin / grossLoss) : (grossWin > 0 ? 99.99 : 0);
const avgWin = wins > 0 ? grossWin / wins : 0;
const avgLoss = lossCount > 0 ? grossLoss / lossCount : 0;
const payoff = avgLoss > 0 ? (avgWin / avgLoss) : avgWin;
return { winRate, profitFactor, payoff, totalClosed: closedTrades.length };
}
function recordTrade(time, type, qty, price, netPnl, equityRef, isClosing = false) {
const pctBanca = equityRef > 0 ? (netPnl / equityRef) * 100 : 0;
state.tradeHistory.unshift({
time,
ticker: state.ticker,
type,
qty,
price,
netPnl,
pctBanca,
isClosing
});
const tbody = document.getElementById('tradeHistoryBody');
if (!tbody) return;
const tr = document.createElement('tr');
const pnlClass = netPnl > 0 ? 'positive' : (netPnl < 0 ? 'negative' : 'neutral');
const opClass = (type.includes('COMPRA') || type.includes('C.LIM')) ? 'positive' : 'sell-blue';
tr.innerHTML =
'<td class="mono">' + time.slice(-5) + '</td>' +
'<td class="' + opClass + '"><strong>' + type + '</strong></td>' +
'<td class="mono">' + formatQty(qty) + '</td>' +
'<td class="mono">' + formatNum(price) + '</td>' +
'<td class="mono ' + pnlClass + '">' + formatMoney(netPnl) + '</td>';
tbody.prepend(tr);
}
// =========================================================================
// 8. EXPORTAÇÃO PARA EXCEL COM ESTATÍSTICAS PROFISSIONAIS
// =========================================================================
function exportReportToExcel() {
if (state.tradeHistory.length === 0) {
showToast('Nenhuma operação executada para exportar.', 'error');
return;
}
if (typeof XLSX === 'undefined') {
showToast('Biblioteca Excel indisponível no momento.', 'error');
return;
}
const equity = getCurrentEquity();
const totalReturnPct = ((equity - state.initialCapital) / state.initialCapital) * 100;
const stats = getPerformanceStats();
const summarySheetData = [
{ 'Indicador': 'Ativo Operado', 'Valor': state.ticker + ' (' + state.timeframeMinutes + 'm)' },
{ 'Indicador': 'Banca Inicial (R$)', 'Valor': Number(state.initialCapital.toFixed(2)) },
{ 'Indicador': 'Patrimônio Final (R$)', 'Valor': Number(equity.toFixed(2)) },
{ 'Indicador': 'Resultado Líquido Total (R$)', 'Valor': Number((equity - state.initialCapital).toFixed(2)) },
{ 'Indicador': 'Rentabilidade Total da Banca (%)', 'Valor': (totalReturnPct >= 0 ? '+' : '') + totalReturnPct.toFixed(2) + '%' },
{ 'Indicador': 'Operações Encerradas', 'Valor': stats.totalClosed },
{ 'Indicador': 'Taxa de Acerto (%)', 'Valor': stats.winRate.toFixed(1) + '%' },
{ 'Indicador': 'Fator de Lucro (Profit Factor)', 'Valor': Number(stats.profitFactor.toFixed(2)) },
{ 'Indicador': 'Payoff (Média Ganho / Média Perda)', 'Valor': Number(stats.payoff.toFixed(2)) }
];
const tradesSheetData = state.tradeHistory.slice().reverse().map((t, idx) => ({
'Nº': idx + 1,
'Data / Hora': t.time,
'Ativo': t.ticker,
'Operação': t.type,
'Quantidade': t.qty,
'Preço Execução (R$)': Number(t.price.toFixed(2)),
'Resultado Líquido (R$)': Number(t.netPnl.toFixed(2)),
'Impacto na Banca (%)': (t.pctBanca >= 0 ? '+' : '') + t.pctBanca.toFixed(2) + '%'
}));
const wb = XLSX.utils.book_new();
const wsSummary = XLSX.utils.json_to_sheet(summarySheetData);
const wsTrades = XLSX.utils.json_to_sheet(tradesSheetData);
XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo_Performance');
XLSX.utils.book_append_sheet(wb, wsTrades, 'Historico_Ordens');
XLSX.writeFile(wb, 'Relatorio_B3_' + state.ticker + '_' + new Date().toISOString().slice(0, 10) + '.xlsx');
showToast('Relatório Excel profissional exportado com sucesso!', 'success');
}
// =========================================================================
// 9. ATUALIZAÇÃO DA INTERFACE
// =========================================================================
function updateUI() {
const floating = getFloatingPnl();
const equity = getCurrentEquity();
const stats = getPerformanceStats();
const elEquity = document.getElementById('uiEquity');
if (elEquity) {
elEquity.textContent = formatMoney(equity);
elEquity.className = 'metric-value ' + (equity > state.initialCapital ? 'positive' : equity < state.initialCapital ? 'negative' : 'neutral');
}
const elBal = document.getElementById('uiBalance');
if (elBal) elBal.textContent = formatMoney(state.balance);
const elMargin = document.getElementById('uiMargin');
if (elMargin) elMargin.textContent = formatMoney(state.position.marginUsed);
const elFloat = document.getElementById('uiFloatingPnl');
if (elFloat) {
elFloat.textContent = formatMoney(floating);
elFloat.className = 'metric-value ' + (floating > 0 ? 'positive' : floating < 0 ? 'negative' : 'neutral');
}
const elReal = document.getElementById('uiRealizedPnl');
if (elReal) {
elReal.textContent = formatMoney(state.realizedPnl);
elReal.className = 'metric-value ' + (state.realizedPnl > 0 ? 'positive' : state.realizedPnl < 0 ? 'negative' : 'neutral');
}
const elWinRate = document.getElementById('uiWinRate');
if (elWinRate) {
elWinRate.textContent = stats.winRate.toFixed(0) + '% | ' + stats.profitFactor.toFixed(2);
elWinRate.className = 'metric-value ' + (stats.profitFactor >= 1.5 ? 'positive' : stats.totalClosed > 0 && stats.profitFactor < 1 ? 'negative' : 'neutral');
}
const totalSec = getSecondsPerCandle();
const elTimer = document.getElementById('uiCandleTimer');
if (elTimer) {
elTimer.textContent = String(state.currentSecond).padStart(2, '0') + 's / ' + totalSec + 's';
}
const elProgress = document.getElementById('uiCandleProgress');
if (elProgress) {
elProgress.style.width = ((state.currentSecond / totalSec) * 100) + '%';
}
const elTicker = document.getElementById('uiTicker');
if (elTicker) elTicker.textContent = state.ticker + ' (' + state.timeframeMinutes + 'm)';
const elDate = document.getElementById('uiDate');
if (elDate) elDate.textContent = 'Pregão: ' + (state.activeCandle ? state.activeCandle.date : '--/--/----');
const elPrice = document.getElementById('uiPrice');
if (elPrice) elPrice.textContent = formatMoney(state.lastPrice);
const firstOpen = state.candles.length > 0 ? state.candles[0].open : state.lastPrice;
const dayChangePct = firstOpen > 0 ? ((state.lastPrice - firstOpen) / firstOpen) * 100 : 0;
const elChange = document.getElementById('uiChange');
if (elChange) {
elChange.textContent = (dayChangePct >= 0 ? '+' : '') + dayChangePct.toFixed(2) + '%';
elChange.className = 'price-change ' + (dayChangePct >= 0 ? 'positive' : 'negative');
}
if (state.activeCandle) {
const c = state.activeCandle;
const tooltip = document.getElementById('ohlcTooltip');
if (tooltip) {
tooltip.textContent = 'Candle #' + (state.currentIndex + 1) + ' | A: ' + formatNum(c.open) + ' | M: ' + formatNum(c.high) + ' | m: ' + formatNum(c.low) + ' | F: ' + formatNum(c.close) + ' (' + state.currentSecond + 's)';
}
}
const elAsk = document.getElementById('uiAskPrice');
if (elAsk) elAsk.textContent = formatMoney(state.askPrice);
const elBid = document.getElementById('uiBidPrice');
if (elBid) elBid.textContent = formatMoney(state.bidPrice);
const elSpread = document.getElementById('uiSpread');
if (elSpread) elSpread.textContent = formatMoney(state.askPrice - state.bidPrice);
const qty = parseInt(document.getElementById('orderQty').value, 10) || 0;
const est = getOrderEstimate(qty);
const elTotal = document.getElementById('uiOrderTotal');
if (elTotal) elTotal.textContent = formatMoney(est.volume);
const elFee = document.getElementById('uiOrderFee');
if (elFee) elFee.textContent = formatMoney(est.fee);
const elSlip = document.getElementById('uiOrderSlippage');
if (elSlip) elSlip.textContent = formatMoney(est.slippageCost);
const posContainer = document.getElementById('positionDetails');
const btnClose = document.getElementById('btnClosePos');
const btnBe = document.getElementById('btnBreakeven');
if (state.position.side && state.position.qty > 0) {
if (btnClose) btnClose.disabled = false;
if (btnBe) btnBe.disabled = false;
const sideBadge = state.position.side === 'LONG'
? '<strong class="positive">COMPRADO (Long)</strong>'
: '<strong class="sell-blue">VENDIDO (Short)</strong>';
const pnlColor = floating >= 0 ? 'positive' : 'negative';
const liqPrice = state.position.side === 'LONG'
? Math.max(0.01, state.position.avgPrice - (state.position.marginUsed * 0.75) / state.position.qty)
: state.position.avgPrice + (state.position.marginUsed * 0.75) / state.position.qty;
if (posContainer) {
    posContainer.className = 'pos-grid';
    posContainer.innerHTML =
        '<div class="pos-item"><span>Direção</span>' + sideBadge + '</div>' +
        '<div class="pos-item"><span>Quantidade</span><strong class="mono">' + formatQty(state.position.qty) + '</strong></div>' +
        '<div class="pos-item"><span>Preço Médio</span><strong class="mono">' + formatMoney(state.position.avgPrice) + '</strong></div>' +
        '<div class="pos-item"><span>Stop Out Est.</span><strong class="mono negative">' + formatMoney(liqPrice) + '</strong></div>' +
        '<div class="pos-item" style="grid-column: span 2;">' +
            '<span>Lucro / Prejuízo Aberto</span>' +
            '<strong class="mono ' + pnlColor + '" style="font-size: 13px;">' + formatMoney(floating) + '</strong>' +
        '</div>';
}
} else {
if (btnClose) btnClose.disabled = true;
if (btnBe) btnBe.disabled = true;
if (posContainer) {
posContainer.className = 'empty-state';
posContainer.textContent = state.dailyLossBlocked
? '🚫 Bloqueado por Loss Máximo Diário.'
: 'Nenhuma posição aberta no momento.';
}
}
}
// =========================================================================
// 10. RENDERIZAÇÃO DO GRÁFICO (CANDLES, VOLUME, VWAP, MÁX/MÍN DO DIA)
// =========================================================================
function getVisibleSliceInfo() {
const series = state.candles.slice(0, state.currentIndex);
if (state.activeCandle && state.currentIndex < state.candles.length) {
series.push(state.activeCandle);
}
const totalLen = series.length;
const maxOffset = Math.max(0, totalLen - 5);
state.viewOffset = Math.min(Math.max(0, state.viewOffset), maxOffset);
const endIdx = totalLen - state.viewOffset;
const startIdx = Math.max(0, endIdx - state.visibleCandles);
const visible = series.slice(startIdx, endIdx);
return { series, visible, startIdx, endIdx };
}
function drawChart() {
if (!canvas) return;
const dpr = window.devicePixelRatio || 1;
const rect = canvas.getBoundingClientRect();
const W = rect.width;
const H = rect.height;
if (W <= 0 || H <= 0) return;
canvas.width = Math.round(W * dpr);
canvas.height = Math.round(H * dpr);
ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
ctx.clearRect(0, 0, W, H);
const { series, visible, startIdx, endIdx } = getVisibleSliceInfo();
if (visible.length === 0) return;
const padLeft = 14;
const padRight = 72;
const padTop = 34;
const padBottom = 24;
const volHeight = 52; // Faixa reservada na base para o histograma de volume
const plotW = W - padLeft - padRight;
const plotH = H - padTop - padBottom - volHeight;
let minPrice = Infinity;
let maxPrice = -Infinity;
let maxVol = 1;
// Calcula Máxima e Mínima acumuladas até o momento no pregão
let dayHigh = -Infinity;
let dayLow = Infinity;
for (let s of series) {
if (s.high > dayHigh) dayHigh = s.high;
if (s.low < dayLow) dayLow = s.low;
}
for (let i = 0; i < visible.length; i++) {
const c = visible[i];
const idx = startIdx + i;
if (c.low < minPrice) minPrice = c.low;
if (c.high > maxPrice) maxPrice = c.high;
if ((c.volume || 0) > maxVol) maxVol = c.volume;
if (state.bbLower[idx] && state.bbLower[idx] < minPrice) minPrice = state.bbLower[idx];
if (state.bbUpper[idx] && state.bbUpper[idx] > maxPrice) maxPrice = state.bbUpper[idx];
}
if (state.position.side && state.position.avgPrice > 0) {
minPrice = Math.min(minPrice, state.position.avgPrice);
maxPrice = Math.max(maxPrice, state.position.avgPrice);
}
const baseRange = Math.max(0.05, maxPrice - minPrice);
const midPrice = (maxPrice + minPrice) / 2 + state.yPan;
const scaledHalfRange = (baseRange * 1.16 * state.yScale) / 2;
minPrice = Math.max(0.01, midPrice - scaledHalfRange);
maxPrice = midPrice + scaledHalfRange;
const priceRange = Math.max(0.02, maxPrice - minPrice);
const priceToY = (p) => padTop + ((maxPrice - p) / priceRange) * plotH;
const yToPrice = (y) => maxPrice - ((y - padTop) / plotH) * priceRange;
state.lastChartMetrics = { padLeft, padRight, padTop, padBottom, plotW, plotH, minPrice, maxPrice, priceToY, yToPrice };
// Grade Horizontal
ctx.strokeStyle = '#1f2638';
ctx.lineWidth = 1;
ctx.font = '11px "JetBrains Mono", monospace';
ctx.fillStyle = '#8b95a5';
const gridLines = 6;
for (let g = 0; g <= gridLines; g++) {
const y = padTop + (plotH / gridLines) * g;
const pVal = maxPrice - (priceRange / gridLines) * g;
ctx.beginPath();
ctx.moveTo(padLeft, y);
ctx.lineTo(W - padRight, y);
ctx.stroke();
ctx.fillText(formatNum(pVal), W - padRight + 8, y + 4);
}
// Separador da área de Volume
const volTopY = padTop + plotH + 4;
ctx.strokeStyle = '#2a3042';
ctx.beginPath();
ctx.moveTo(padLeft, volTopY);
ctx.lineTo(W - padRight, volTopY);
ctx.stroke();
// Referências de Máxima e Mínima do Pregão
[
{ val: dayHigh, label: 'MÁX DIA', color: 'rgba(0, 200, 83, 0.35)' },
{ val: dayLow, label: 'MÍN DIA', color: 'rgba(255, 61, 87, 0.35)' }
].forEach(ref => {
if (isFinite(ref.val)) {
const yRef = priceToY(ref.val);
if (yRef >= padTop && yRef <= padTop + plotH) {
ctx.save();
ctx.strokeStyle = ref.color;
ctx.setLineDash([3, 5]);
ctx.lineWidth = 1;
ctx.beginPath();
ctx.moveTo(padLeft, yRef);
ctx.lineTo(W - padRight, yRef);
ctx.stroke();
ctx.fillStyle = ref.color;
ctx.font = '9px "JetBrains Mono", monospace';
ctx.fillText(ref.label + ' ' + formatNum(ref.val), padLeft + 4, yRef - 3);
ctx.restore();
}
}
});
const candleSlotW = plotW / Math.max(state.visibleCandles, visible.length);
const candleBodyW = Math.max(3, candleSlotW * 0.68);
// Bandas de Bollinger
ctx.strokeStyle = 'rgba(41, 98, 255, 0.55)';
ctx.lineWidth = 1.2;
[state.bbUpper, state.bbLower].forEach(band => {
ctx.beginPath();
let started = false;
for (let i = startIdx; i < endIdx; i++) {
const val = band[i];
if (val === null || val === undefined) continue;
const x = padLeft + (i - startIdx + 0.5) * candleSlotW;
const y = priceToY(val);
if (!started) { ctx.moveTo(x, y); started = true; }
else { ctx.lineTo(x, y); }
}
ctx.stroke();
});
// VWAP Institucional (Roxa)
ctx.strokeStyle = '#d500f9';
ctx.lineWidth = 1.6;
ctx.beginPath();
let vwapStarted = false;
for (let i = startIdx; i < endIdx; i++) {
const val = state.vwap[i];
if (val === undefined) continue;
const x = padLeft + (i - startIdx + 0.5) * candleSlotW;
const y = priceToY(val);
if (!vwapStarted) { ctx.moveTo(x, y); vwapStarted = true; }
else { ctx.lineTo(x, y); }
}
ctx.stroke();
// MME 9 (Amarela)
ctx.strokeStyle = '#ffb300';
ctx.lineWidth = 1.5;
ctx.beginPath();
let emaStarted = false;
for (let i = startIdx; i < endIdx; i++) {
const val = state.ema9[i];
if (val === undefined) continue;
const x = padLeft + (i - startIdx + 0.5) * candleSlotW;
const y = priceToY(val);
if (!emaStarted) { ctx.moveTo(x, y); emaStarted = true; }
else { ctx.lineTo(x, y); }
}
ctx.stroke();
// Candles + Histograma de Volume
const volBaseY = H - padBottom;
for (let i = 0; i < visible.length; i++) {
const c = visible[i];
const xCenter = padLeft + (i + 0.5) * candleSlotW;
const isBull = c.close >= c.open;
const color = isBull ? '#00c853' : '#ff3d57';
// Barra de Volume na base
const vRatio = Math.min(1, (c.volume || 0) / maxVol);
const barH = Math.max(2, vRatio * (volHeight - 8));
ctx.fillStyle = isBull ? 'rgba(0, 200, 83, 0.32)' : 'rgba(255, 61, 87, 0.32)';
ctx.fillRect(xCenter - candleBodyW / 2, volBaseY - barH, candleBodyW, barH);

// Candle
const yHigh = priceToY(c.high);
const yLow = priceToY(c.low);
const yOpen = priceToY(c.open);
const yClose = priceToY(c.close);

ctx.strokeStyle = color;
ctx.lineWidth = 1.3;
ctx.beginPath();
ctx.moveTo(xCenter, yHigh);
ctx.lineTo(xCenter, yLow);
ctx.stroke();

const bodyTop = Math.min(yOpen, yClose);
const bodyH = Math.max(2, Math.abs(yClose - yOpen));
ctx.fillStyle = color;
ctx.fillRect(xCenter - candleBodyW / 2, bodyTop, candleBodyW, bodyH);
}
// Linha do Preço Médio da Posição Aberta
if (state.position.side && state.position.avgPrice > 0) {
const yAvg = priceToY(state.position.avgPrice);
ctx.strokeStyle = state.position.side === 'LONG' ? '#00c853' : '#2962ff';
ctx.setLineDash([5, 5]);
ctx.lineWidth = 1.6;
ctx.beginPath();
ctx.moveTo(padLeft, yAvg);
ctx.lineTo(W - padRight, yAvg);
ctx.stroke();
ctx.setLineDash([]);
const posTag = 'POSIÇÃO ' + state.position.side + ' (' + formatQty(state.position.qty) + '): MÉDIO ' + formatNum(state.position.avgPrice);
ctx.font = 'bold 10px "Inter", sans-serif';
const posBoxW = ctx.measureText(posTag).width + 12;

ctx.fillStyle = state.position.side === 'LONG' ? '#00c853' : '#2962ff';
ctx.fillRect(padLeft + 4, yAvg - 16, posBoxW, 15);
ctx.fillStyle = '#fff';
ctx.fillText(posTag, padLeft + 10, yAvg - 5);
}
// Linhas do Usuário
const lineStyles = {
support:   { color: '#00c853', tag: 'SUPORTE', dash: [] },
stoploss:  { color: '#ff3d57', tag: 'STOP LOSS', dash: [6, 3] },
buylimit:  { color: '#2962ff', tag: 'COMPRA LIMITE', dash: [4, 4] },
selllimit: { color: '#ff9100', tag: 'VENDA LIMITE', dash: [4, 4] }
};
state.horizontalLines.forEach((line, idx) => {
const y = priceToY(line.price);
if (y < padTop - 10 || y > padTop + plotH + 10) return;
const st = lineStyles[line.type] || lineStyles.support;
const isHovered = idx === state.hoveredLineIndex || idx === state.draggingLineIndex;

ctx.strokeStyle = st.color;
ctx.lineWidth = isHovered ? 2.8 : 1.8;
ctx.setLineDash(st.dash);
ctx.beginPath();
ctx.moveTo(padLeft, y);
ctx.lineTo(W - padRight, y);
ctx.stroke();
ctx.setLineDash([]);

let tagText = '#' + line.id + ' ' + st.tag + ': ' + formatNum(line.price);
if (line.type === 'buylimit' || line.type === 'selllimit') {
    const role = getLineRoleDescription(line);
    tagText = '#' + line.id + ' ' + st.tag + ' (' + formatQty(line.qty) + ' | ' + role + '): ' + formatNum(line.price);
}

ctx.font = 'bold 10px "Inter", sans-serif';
const boxW = ctx.measureText(tagText).width + 14;

ctx.fillStyle = st.color;
ctx.fillRect(W - padRight - boxW - 6, y - 16, boxW, 15);
ctx.fillStyle = (line.type === 'support' || line.type === 'selllimit') ? '#0b0e14' : '#ffffff';
ctx.fillText(tagText, W - padRight - boxW, y - 5);
});
// Linha do Preço Atual
if (state.lastPrice > 0) {
const yLast = priceToY(state.lastPrice);
if (yLast >= padTop && yLast <= padTop + plotH) {
ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
ctx.setLineDash([2, 3]);
ctx.beginPath();
ctx.moveTo(padLeft, yLast);
ctx.lineTo(W - padRight, yLast);
ctx.stroke();
ctx.setLineDash([]);
    ctx.fillStyle = '#2962ff';
    ctx.fillRect(W - padRight + 2, yLast - 9, padRight - 4, 18);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px "JetBrains Mono", monospace';
    ctx.fillText(formatNum(state.lastPrice), W - padRight + 8, yLast + 4);
}
}
// Mira do Mouse
if (state.mouseX > padLeft && state.mouseX < W - padRight &&
state.mouseY > padTop && state.mouseY < padTop + plotH) {
const hoverPrice = yToPrice(state.mouseY);
ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
ctx.setLineDash([3, 3]);
ctx.beginPath();
ctx.moveTo(padLeft, state.mouseY);
ctx.lineTo(W - padRight, state.mouseY);
ctx.moveTo(state.mouseX, padTop);
ctx.lineTo(state.mouseX, padTop + plotH);
ctx.stroke();
ctx.setLineDash([]);
ctx.fillStyle = '#334155';
ctx.fillRect(W - padRight + 2, state.mouseY - 9, padRight - 4, 18);
ctx.fillStyle = '#f8fafc';
ctx.font = '11px "JetBrains Mono", monospace';
ctx.fillText(formatNum(hoverPrice), W - padRight + 8, state.mouseY + 4);
}
}
// =========================================================================
// 11. CONTROLES DO SIMULADOR, ATALHOS DE TECLADO & MOUSE
// =========================================================================
function startSimulation() {
if (state.isPlaying) return;
state.isPlaying = true;
const btn = document.getElementById('btnPlayPause');
if (btn) {
btn.textContent = '⏸ Pausar';
btn.style.backgroundColor = '#ff9100';
}
state.timerId = setInterval(stepOneSecond, state.speedMs);
}
function pauseSimulation() {
state.isPlaying = false;
const btn = document.getElementById('btnPlayPause');
if (btn) {
btn.textContent = '▶ Iniciar Pregão';
btn.style.backgroundColor = '';
}
if (state.timerId) {
clearInterval(state.timerId);
state.timerId = null;
}
}
function togglePlayPause() {
if (state.isPlaying) pauseSimulation();
else startSimulation();
}
function setSpeed(ms) {
state.speedMs = ms;
document.querySelectorAll('.speed-btn').forEach(btn => {
btn.classList.toggle('active', parseInt(btn.dataset.speed, 10) === ms);
});
if (state.isPlaying) {
pauseSimulation();
startSimulation();
}
}
function setTimeframe(tfMinutes) {
if (state.timeframeMinutes === tfMinutes) return;
const wasPlaying = state.isPlaying;
pauseSimulation();
const oldSecPerCandle = state.timeframeMinutes * 60;
const totalElapsedSeconds = (state.currentIndex * oldSecPerCandle) + state.currentSecond;
state.timeframeMinutes = tfMinutes;
document.querySelectorAll('.tf-btn').forEach(btn => {
btn.classList.toggle('active', parseInt(btn.dataset.tf, 10) === tfMinutes);
});
const newSecPerCandle = getSecondsPerCandle();
const sub = document.getElementById('uiTopSubtitle');
if (sub) sub.textContent = 'Modo Realista B3 | Tempo Gráfico: ' + tfMinutes + 'm (' + newSecPerCandle + 's)';
const tLabel = document.getElementById('uiTimerLabel');
if (tLabel) tLabel.textContent = 'Candle (' + newSecPerCandle + 's)';
state.candles = buildTimeframeCandles(state.baseCandles, tfMinutes);
const newIndex = Math.min(state.candles.length - 1, Math.floor(totalElapsedSeconds / newSecPerCandle));
const newSecond = totalElapsedSeconds % newSecPerCandle;
state.currentIndex = newIndex;
state.currentSecond = 0;
const target = state.candles[state.currentIndex];
if (target) {
state.activeCandle = {
date: target.date,
open: target.open,
high: target.open,
low: target.open,
close: target.open,
volume: Math.floor((target.volume || 20000) * (newSecond / newSecPerCandle))
};
for (let s = 1; s <= newSecond; s++) {
    const p = computeIntradayPrice(target, s, newSecPerCandle);
    state.activeCandle.close = p;
    if (p > state.activeCandle.high) state.activeCandle.high = p;
    if (p < state.activeCandle.low) state.activeCandle.low = p;
}
state.currentSecond = newSecond;
updateMarketPrice(state.activeCandle.close);
}
state.viewOffset = 0;
recalculateIndicators();
updateUI();
drawChart();
if (wasPlaying) startSimulation();
showToast('Tempo gráfico alterado para ' + tfMinutes + 'm mantendo sua operação aberta.', 'info');
}
function loadMarketDataset(ticker, label, base1mCandles) {
pauseSimulation();
state.ticker = ticker;
state.marketLabel = label;
state.baseCandles = base1mCandles;
state.candles = buildTimeframeCandles(base1mCandles, state.timeframeMinutes);
// Inicia sempre no primeiro candle (Candle #1)
state.currentIndex = 0;
const selectedCap = parseFloat(document.getElementById('capitalSelect').value) || 1000.00;
state.initialCapital = selectedCap;
state.balance = selectedCap;
state.realizedPnl = 0;
state.dailyLossBlocked = false;
state.position = { side: null, qty: 0, avgPrice: 0, marginUsed: 0 };
state.tradeHistory = [];
state.visibleCandles = 55;
state.viewOffset = 0;
state.yScale = 1.0;
state.yPan = 0.0;
state.horizontalLines = [];
state.nextLineNumber = 1;
state.drawingMode = null;
updateDrawingButtonsUI();
const tbody = document.getElementById('tradeHistoryBody');
if (tbody) tbody.innerHTML = '';
initActiveCandle();
recalculateIndicators();
updateUI();
drawChart();
}
function findHoveredLineIndex(mouseY) {
if (!state.lastChartMetrics) return -1;
const { priceToY } = state.lastChartMetrics;
for (let i = state.horizontalLines.length - 1; i >= 0; i--) {
const lineY = priceToY(state.horizontalLines[i].price);
if (Math.abs(mouseY - lineY) <= 7) return i;
}
return -1;
}
function getLineDisplayName(type) {
if (type === 'support') return 'Suporte';
if (type === 'stoploss') return 'Stop Loss';
if (type === 'buylimit') return 'Compra Limite';
if (type === 'selllimit') return 'Venda Limite';
return 'Linha';
}
function setupChartInteractions() {
if (!canvas) return;
canvas.addEventListener('wheel', function(e) {
e.preventDefault();
if (e.shiftKey) {
const factor = e.deltaY > 0 ? 1.12 : 0.88;
state.yScale = Math.min(4.0, Math.max(0.25, state.yScale * factor));
} else {
const delta = e.deltaY > 0 ? 5 : -5;
state.visibleCandles = Math.min(220, Math.max(12, state.visibleCandles + delta));
}
drawChart();
}, { passive: false });
canvas.addEventListener('mousedown', function(e) {
drawChart();
const rect = canvas.getBoundingClientRect();
const x = e.clientX - rect.left;
const y = e.clientY - rect.top;
if (!state.lastChartMetrics) return;
const { padLeft, padRight, padTop, plotH, yToPrice } = state.lastChartMetrics;

if (state.drawingMode) {
    if (x >= padLeft && x <= rect.width - padRight && y >= padTop && y <= padTop + plotH) {
        const clickedPrice = Number(yToPrice(y).toFixed(2));
        const orderQty = parseInt(document.getElementById('orderQty').value, 10) || 100;

        if (state.drawingMode === 'buylimit' && clickedPrice >= state.askPrice) {
            showToast('Compra Limite deve ficar ABAIXO do Ask (' + formatMoney(state.askPrice) + ').', 'error');
            return;
        }
        if (state.drawingMode === 'selllimit' && clickedPrice <= state.bidPrice) {
            showToast('Venda Limite deve ficar ACIMA do Bid (' + formatMoney(state.bidPrice) + ').', 'error');
            return;
        }

        if (state.drawingMode === 'stoploss') {
            state.horizontalLines = state.horizontalLines.filter(l => l.type !== 'stoploss');
        }

        const lineId = state.nextLineNumber++;
        const newLine = {
            id: lineId,
            type: state.drawingMode,
            price: clickedPrice,
            qty: orderQty
        };

        state.horizontalLines.push(newLine);

        const roleText = (state.drawingMode === 'buylimit' || state.drawingMode === 'selllimit')
            ? (' (' + formatQty(orderQty) + ' ações - ' + getLineRoleDescription(newLine) + ')')
            : '';

        showToast('#' + lineId + ' ' + getLineDisplayName(state.drawingMode) + roleText + ' definida em ' + formatMoney(clickedPrice), 'success');

        if (state.drawingMode === 'stoploss') {
            checkStopLossLines();
            updateUI();
        }

        state.drawingMode = null;
        updateDrawingButtonsUI();
        drawChart();
    }
    return;
}

const hitIdx = findHoveredLineIndex(y);
if (hitIdx !== -1) {
    state.draggingLineIndex = hitIdx;
    return;
}

state.isDraggingChart = true;
state.dragStartX = x;
state.dragStartY = y;
state.dragStartOffset = state.viewOffset;
state.dragStartYPan = state.yPan;
canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('mousemove', function(e) {
const rect = canvas.getBoundingClientRect();
state.mouseX = e.clientX - rect.left;
state.mouseY = e.clientY - rect.top;
if (!state.lastChartMetrics) return;
const { plotW, plotH, minPrice, maxPrice, yToPrice } = state.lastChartMetrics;

if (state.draggingLineIndex !== -1) {
    const newPrice = Number(Math.max(0.01, yToPrice(state.mouseY)).toFixed(2));
    state.horizontalLines[state.draggingLineIndex].price = newPrice;
    drawChart();
    return;
}

if (state.isDraggingChart) {
    const dx = state.mouseX - state.dragStartX;
    const dy = state.mouseY - state.dragStartY;

    const pxPerCandle = plotW / state.visibleCandles;
    const candleShift = Math.round(dx / pxPerCandle);
    state.viewOffset = Math.max(0, state.dragStartOffset + candleShift);

    const pricePerPx = (maxPrice - minPrice) / plotH;
    state.yPan = state.dragStartYPan + dy * pricePerPx;

    drawChart();
    return;
}

const hitIdx = findHoveredLineIndex(state.mouseY);
state.hoveredLineIndex = hitIdx;
if (!state.drawingMode) {
    canvas.classList.toggle('hover-line', hitIdx !== -1);
}

drawChart();
});
window.addEventListener('mouseup', function() {
if (state.draggingLineIndex !== -1) {
const movedLine = state.horizontalLines[state.draggingLineIndex];
state.draggingLineIndex = -1;
if (movedLine) {
if (movedLine.type === 'buylimit' && movedLine.price >= state.askPrice) {
movedLine.price = Number(Math.max(0.01, state.askPrice - 0.01).toFixed(2));
showToast('#' + movedLine.id + ' Compra Limite ajustada para 1 tick abaixo do Ask (' + formatMoney(movedLine.price) + ').', 'error');
} else if (movedLine.type === 'selllimit' && movedLine.price <= state.bidPrice) {
movedLine.price = Number((state.bidPrice + 0.01).toFixed(2));
showToast('#' + movedLine.id + ' Venda Limite ajustada para 1 tick acima do Bid (' + formatMoney(movedLine.price) + ').', 'error');
} else {
showToast('#' + movedLine.id + ' ' + getLineDisplayName(movedLine.type) + ' ajustada para ' + formatMoney(movedLine.price));
}
        if (movedLine.type === 'stoploss') {
            checkStopLossLines();
            updateUI();
        }
        drawChart();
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
const hitIdx = findHoveredLineIndex(y);
if (hitIdx !== -1) {
const removed = state.horizontalLines.splice(hitIdx, 1)[0];
state.hoveredLineIndex = -1;
showToast('#' + removed.id + ' ' + getLineDisplayName(removed.type) + ' removida.');
drawChart();
}
});
canvas.addEventListener('mouseleave', function() {
state.mouseX = -1;
state.mouseY = -1;
drawChart();
});
}
// =========================================================================
// 12. INICIALIZAÇÃO DOS EVENTOS E ATALHOS
// =========================================================================
function initEvents() {
document.getElementById('btnPlayPause').addEventListener('click', togglePlayPause);
document.getElementById('btnStep').addEventListener('click', stepOneSecond);
document.getElementById('btnNextCandle').addEventListener('click', forceCloseCandle);
document.getElementById('btnReset').addEventListener('click', () => {
loadMarketDataset(state.ticker, state.marketLabel, state.baseCandles);
showToast('Simulador reiniciado para o início do pregão.');
});
document.getElementById('btnExportExcel').addEventListener('click', exportReportToExcel);
document.querySelectorAll('.speed-btn').forEach(btn => {
btn.addEventListener('click', () => setSpeed(parseInt(btn.dataset.speed, 10)));
});
document.querySelectorAll('.tf-btn').forEach(btn => {
btn.addEventListener('click', () => setTimeframe(parseInt(btn.dataset.tf, 10)));
});
document.getElementById('capitalSelect').addEventListener('change', () => {
loadMarketDataset(state.ticker, state.marketLabel, state.baseCandles);
showToast('Banca inicial alterada para ' + formatMoney(state.initialCapital) + '.');
});
document.getElementById('presetSelect').addEventListener('change', (e) => {
const data = generatePresetData(e.target.value);
loadMarketDataset(data.ticker, data.label, data.candles);
});
document.getElementById('fileUpload').addEventListener('change', handleFileUpload);
document.getElementById('orderQty').addEventListener('input', () => {
updateUI();
if (state.drawingMode) updateDrawingButtonsUI();
});
document.querySelectorAll('.qty-btn').forEach(btn => {
btn.addEventListener('click', () => {
document.getElementById('orderQty').value = btn.dataset.qty;
updateUI();
if (state.drawingMode) updateDrawingButtonsUI();
});
});
document.getElementById('btnBuy').addEventListener('click', () => executeOrder('BUY'));
document.getElementById('btnSell').addEventListener('click', () => executeOrder('SELL'));
document.getElementById('btnClosePos').addEventListener('click', () => closeCurrentPosition('ZERAGEM'));
document.getElementById('btnBreakeven').addEventListener('click', moveStopToBreakeven);
document.getElementById('btnAddSupport').addEventListener('click', () => setDrawingMode('support'));
document.getElementById('btnAddStopLoss').addEventListener('click', () => setDrawingMode('stoploss'));
document.getElementById('btnAddBuyLimit').addEventListener('click', () => setDrawingMode('buylimit'));
document.getElementById('btnAddSellLimit').addEventListener('click', () => setDrawingMode('selllimit'));
document.getElementById('btnClearLines').addEventListener('click', () => {
state.horizontalLines = [];
state.drawingMode = null;
updateDrawingButtonsUI();
drawChart();
showToast('Todas as linhas e ordens apregoadas foram removidas.');
});
document.getElementById('btnResetZoom').addEventListener('click', () => {
state.visibleCandles = 55;
state.viewOffset = 0;
state.yScale = 1.0;
state.yPan = 0.0;
drawChart();
});
// Atalhos rápidos de teclado (Z = Zerar, C = Cancelar ordens)
window.addEventListener('keydown', (e) => {
if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
const key = e.key.toLowerCase();
if (key === 'z' && state.position.side) {
closeCurrentPosition('ZERAGEM [Z]');
} else if (key === 'c') {
state.horizontalLines = [];
state.drawingMode = null;
updateDrawingButtonsUI();
drawChart();
showToast('Ordens e linhas canceladas [C].');
}
});
window.addEventListener('resize', drawChart);
}
window.addEventListener('DOMContentLoaded', () => {
initEvents();
setupChartInteractions();
const initial = generatePresetData('PETR4_2024');
loadMarketDataset(initial.ticker, initial.label, initial.candles);
});
