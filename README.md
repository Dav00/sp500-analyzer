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
Estrategia walk-forward **sin sesgo de anticipación**: cada mes compra las N mejores puntuaciones usando solo datos anteriores. Opciones: nº de acciones, comisiones, buffer de permanencia, momentum 12-1, filtro de P/E, objetivo de volatilidad (ajuste diario). Métricas: CAGR, Sharpe, drawdown, bootstrap del alpha (IC 95% y probabilidad de que el alpha sea real), optimizador de N y comparación vs SPY.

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

## Resultados verificados (resumen honesto)

Configuración por defecto actual (momentum 12-1 + objetivo de vol. de cartera 35%, rebalanceo mensual):
- **Mensual (8 años, universo 40)**: CAGR +23,7% vs SPY +13,0%, Sharpe 0,78 vs 0,56, drawdown −30,1% vs −34,1%
- **Mensual (10 años, universo completo ~500)**: CAGR +42,9% vs SPY +12,0%, Sharpe 1,14 vs 0,55, drawdown −35,0% vs −34,1% (verificado con `scripts/experiment.mjs`, datos en caché local)
- **Swing (10 años, umbral ≥70, con costes)**: 54% de acierto, esperanza **+0,58%/operación**; con filtro de régimen +0,65% y drawdown −17,6% vs −22,7%
- Limitaciones conocidas: sesgo de supervivencia (solo empresas actuales), P/E actual aplicado al histórico en el filtro de valoración, y datos de Yahoo/Stooq pueden contener errores

⚠️ Proyecto educativo de análisis cuantitativo; **no es asesoramiento financiero**.
