https://sp500-analyzer.onrender.com/

# 📈 SP500 Analyzer

Aplicación web de **análisis de inversión multi-metodología** para las ~500 acciones del S&P 500, con **backtesting walk-forward** para medir la eficacia real de la metodología y una pantalla específica de **setups de corto plazo (swing)** con su propio backtest.

## Cómo arrancarla

```powershell
cd sp500-analyzer
npm.cmd install      # solo la primera vez
npm.cmd start        # → http://localhost:3000
```

## Variables de entorno

- Sin variables obligatorias: si Yahoo bloquea `quoteSummary` desde IPs de
  datacenter (Render, etc.), el servidor usa la **API pública de Nasdaq** para
  precios objetivo de analistas, consenso y capitalización.
- `FINNHUB_API_KEY` (opcional): respaldo extra con P/E, dividendo y deuda
  (gratis en [finnhub.io](https://finnhub.io)). En Render:
  *Environment → Add Environment Variable* → `FINNHUB_API_KEY`.

## Qué incluye

### 🏆 Ranking (497 valores)
Analiza todo el S&P 500 y lo ordena por puntuación compuesta (0-100): señal (COMPRAR FUERTE → VENDER FUERTE), logo de la empresa, RSI, retornos a 3/12 meses y volatilidad.

### ★ Mi lista (watchlist)
Guarda tickers en el navegador (localStorage). Desde Ranking (☆), Análisis o la propia pestaña.
Opcional: **acciones + precio de compra** → P&amp;L no realizado; al cerrar la posición se registra P&amp;L realizado.
«Actualizar precios» refresca cotización/señal y genera alertas (cambio de señal, RSI extremo, stop/objetivo).

### 📊 Peso por sector
Suma la capitalización de mercado de cada componente del universo y muestra el **peso % por sector GICS** (gráfico + tabla). Al pulsar un sector se listan sus empresas por market cap.

### ⚡ Corto plazo (swing, 2–6 semanas)
Escaneo visual en tarjetas: score, etiqueta (Fuerte / Vigilar), escalera stop→entrada→objetivo y gatillos. Al pulsar una tarjeta se abre el **plan** (R/B, barras de factores, pasos). El backtest histórico queda plegado en «Historial del setup» (opcional).

### 🔍 Análisis de acción
10 años de historial diario (Yahoo Finance con respaldo de Stooq):
- Gráficas: precio + SMA50/200 + Bollinger, RSI, MACD, volumen
- **Precio objetivo de analistas** (media, rango, consenso y nº de analistas)
- **Perfil defensivo**: beta real vs SPY, beta a la baja, correlación y clasificación (Defensiva → Cíclica/Agresiva)
- **6 escenarios futuros explicados en texto** (caída del mercado, recesión, tipos, inflación, papel en cartera)
- Niveles operativos, fundamentales (P/E, capitalización, dividendo)

### 🧪 Backtesting mensual
Spec de producto: **ranking momentum 12-1 puro** (el multi-método queda en la pestaña de análisis), **un solo overlay** (vol de cartera, por defecto 35%), señal al cierre de **T** y ejecución en **T+1**. Universo **fijo**. Régimen SPY opcional con histéresis ±2%. P/E/EBITDA desactivados. «Explorar N» = barrido in-sample; `scripts/experiment.mjs` reporta **in-sample vs holdout**.

### 📚 Metodología (análisis de acción / ranking UI)
| Metodología | Peso | Herramientas |
|---|---|---|
| Tendencia | 25% | SMA 50/200, golden cross, pendiente |
| Momentum | 25% | Retornos 3/6/12m, MACD |
| Reversión a la media | 15% | RSI, Bollinger |
| Riesgo/calidad | 15% | Volatilidad anualizada, ATR, drawdown |
| Flujo de volumen | 20% | OBV, sobretensión de volumen |

## Estructura

```
sp500-analyzer/
├── server.js               # API Express (análisis, ranking, swing, backtests)
├── lib/
│   ├── universe.js         # 503 tickers del S&P 500 con sector GICS
│   ├── domains.js          # dominios web (logos) generados por script
│   ├── indicators.js       # SMA, EMA, RSI, MACD, Bollinger, ATR, OBV…
│   ├── analysis.js         # motor multi-metodología y recomendación
│   ├── profile.js          # perfil defensivo (beta real) + escenarios
│   ├── swing.js            # setup de swing (corto plazo)
│   ├── swingBacktest.js    # backtest específico del setup de swing
│   ├── backtest.js         # backtest walk-forward (mom 12-1 puro, un overlay, T+1)
│   ├── data.js             # Yahoo Finance (cookie+crumb) + Stooq / Nasdaq / Finnhub
│   ├── parse-sp500.mjs     # util: genera universe.js desde Wikipedia
│   └── fetch-domains.mjs   # util: genera domains.js
├── scripts/
│   ├── experiment.mjs      # spec a priori + holdout + sensibilidad acotada
│   └── test-backtest-fixes.mjs
└── public/                 # dashboard oscuro con Chart.js
```

## Resultados y limitaciones

Spec a priori: mom 12-1 puro, topN=5, buffer=3, portVol 35%, T+1, universo fijo (primeros 80 tickers; `node scripts/experiment.mjs --universe=80`):

| Ventana | Estrategia CAGR / Sharpe / DD | SPY | Alpha |
|---|---|---|---|
| In-sample 2016–2022 | 27.1% / 0.87 / −36.9% | 9.6% / 0.40 / −34.1% | +17.4 pp |
| Hold-out 2023–hoy | 28.8% / 0.79 / −34.4% | 16.5% / 0.94 / −19.0% | +12.4 pp |
| Full 2016–hoy | 25.3% / 0.75 / −36.9% | 12.0% / 0.56 / −34.1% | +13.3 pp |

En hold-out el alpha CAGR se mantiene, pero el Sharpe queda por debajo de SPY (más volatilidad/DD). Control multi-método en hold-out: alpha **−7.8 pp** (peor que mom 12-1 puro). Los CAGR antiguos (+40%…) **no son comparables**.

Limitaciones:
- **Sesgo de supervivencia**: universo = S&P 500 actual
- Sin total return completo (dividendos)
- Datos Yahoo/Stooq pueden fallar o tener huecos
- Sensibilidades en `experiment.mjs` no sirven para crownear un ganador

⚠️ Proyecto educativo de análisis cuantitativo; **no es asesoramiento financiero**.
