# 📈 SP500 Analyzer

Aplicación web de **análisis de inversión multi-metodología** para las ~500 acciones del S&P 500, con **backtesting walk-forward** para medir la eficacia real de la metodología y una pantalla específica de **setups de corto plazo (swing)** con su propio backtest.

## Cómo arrancarla

```powershell
cd sp500-analyzer
npm.cmd install      # solo la primera vez
npm.cmd start        # → http://localhost:3000
```

## Variables de entorno

- `FINNHUB_API_KEY` (opcional): Yahoo bloquea el endpoint de fundamentales
  (`quoteSummary`, del que salen los **precios objetivo de analistas**) cuando se
  consulta desde IPs de datacenter como las de Render. Si se define esta clave
  (gratis en [finnhub.io](https://finnhub.io)), el servidor usa Finnhub como
  respaldo para P/E, capitalización, dividendo, deuda y precios objetivo.
  En Render: *Environment → Add Environment Variable* → `FINNHUB_API_KEY`.

## Qué incluye

### 🏆 Ranking (497 valores)
Analiza todo el S&P 500 y lo ordena por puntuación compuesta (0-100): señal (COMPRAR FUERTE → VENDER FUERTE), logo de la empresa, RSI, retornos a 3/12 meses y volatilidad.

### ⚡ Corto plazo (swing, 2-6 semanas)
Pantalla de setups con plan de operación completo (entrada, stop −1,5 ATR, objetivo +3 ATR, ratio R/B, gatillos: cruce MACD, rebote en soporte, volumen alcista). Incluye **backtest propio** (10 años, ~18.000 señales) con métricas de % acierto, esperanza por operación tras costes, filtro de régimen (SPY sobre SMA200), cartera de 20 ranuras y diagnóstico de esperanza por tramo de puntuación.

### 🔍 Análisis de acción
10 años de historial diario (Yahoo Finance con respaldo de Stooq):
- Gráficas: precio + SMA50/200 + Bollinger, RSI, MACD, volumen
- **Precio objetivo de analistas** (media, rango, consenso y nº de analistas)
- **Perfil defensivo**: beta real vs SPY, beta a la baja, correlación y clasificación (Defensiva → Cíclica/Agresiva)
- **6 escenarios futuros explicados en texto** (caída del mercado, recesión, tipos, inflación, papel en cartera)
- Niveles operativos, fundamentales (P/E, capitalización, dividendo)

### 🧪 Backtesting mensual (multi-metodología)
Estrategia walk-forward: cada mes puntúa con datos hasta el cierre de **T** y ejecuta al cierre de **T+1**. Universo **fijo** (primeros N tickers del listado actual; no el ranking de hoy). Buffer de permanencia sobre tenencias previas. Opciones: nº de acciones, comisiones, momentum 12-1, objetivo de volatilidad. Los filtros P/E y EBITDA/Deuda están **desactivados** (fundamentales actuales no son point-in-time). Métricas: CAGR, Sharpe, drawdown, bootstrap del alpha; «explorar N» es un barrido **in-sample**, no holdout.

### 📚 Metodología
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
│   ├── backtest.js         # backtest walk-forward mensual (mom 12-1, regimen, vol-target cartera)
│   ├── data.js             # Yahoo Finance (cookie+crumb) + fallback Stooq y Finnhub
│   ├── parse-sp500.mjs     # util: genera universe.js desde Wikipedia
│   └── fetch-domains.mjs   # util: genera domains.js
├── scripts/
│   └── experiment.mjs      # banco de pruebas: compara variantes de estrategia vs SPY
└── public/                 # dashboard oscuro con Chart.js
```

## Resultados y limitaciones

Tras endurecer el modelo de ejecución (universo fijo, señal T / trade T+1, buffer real, sin P/E/EBITDA look-ahead), **los CAGR publicados antes no son comparables** y hay que re-medir con `scripts/experiment.mjs`.

Limitaciones que siguen:
- **Sesgo de supervivencia**: universo = S&P 500 actual (sin delistados)
- Sin dividendos / total return completo en todas las series
- Datos Yahoo/Stooq pueden fallar o tener huecos
- Barridos de parámetros (`experiment.mjs`, explorar N) son in-sample

⚠️ Proyecto educativo de análisis cuantitativo; **no es asesoramiento financiero**.
