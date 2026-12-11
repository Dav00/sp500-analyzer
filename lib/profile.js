// ============ Perfil defensivo y comportamiento esperado ============
// Calcula la beta real de la accion frente al SPY (regresion de 1 ano),
// su correlacion, beta a la baja y clasifica el perfil de la accion.
export function profileAnalysis(hist, spyHist) {
  const spyMap = new Map(spyHist.dates.map((d, i) => [d, spyHist.closes[i]]));
  const rets = []; // pares [retAccion, retSPY] del ultimo ano
  let prev = null;
  for (let i = 0; i < hist.dates.length; i++) {
    const d = hist.dates[i];
    const sp = spyMap.get(d);
    if (sp == null) continue;
    if (prev) rets.push([hist.closes[i] / prev[0] - 1, sp / prev[1] - 1]);
    prev = [hist.closes[i], sp];
  }
  const r = rets.slice(-252);
  if (r.length < 100) return null;

  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const mS = mean(r.map(p => p[1])), mA = mean(r.map(p => p[0]));
  let cov = 0, varS = 0;
  for (const [a, s] of r) { cov += (a - mA) * (s - mS); varS += (s - mS) ** 2; }
  const beta = cov / varS;
  const corr = cov / Math.sqrt(varS * r.reduce((s, p) => s + (p[0] - mA) ** 2, 0));

  // beta a la baja: sensibilidad solo cuando el SPY cae
  const down = r.filter(p => p[1] < 0);
  let dBeta = null;
  if (down.length > 20) {
    const mSd = mean(down.map(p => p[1])), mAd = mean(down.map(p => p[0]));
    let cd = 0, vd = 0;
    for (const [a, s] of down) { cd += (a - mAd) * (s - mSd); vd += (s - mSd) ** 2; }
    dBeta = cd / vd;
  }

  // ratio de captura: cuanto de la caida del mercado captura la accion
  const capture = down.length > 20
    ? mean(down.map(p => p[0])) / mean(down.map(p => p[1]))
    : null;

  // Perfil: combina beta, correlacion y comportamiento en caidas
  const b = beta ?? 1;
  let label, desc;
  if (b < 0.7) { label = "🛡️ Defensiva"; desc = "Se mueve mucho menos que el mercado; amortigua las correcciones."; }
  else if (b < 0.9) { label = "🧯 Semi-defensiva"; desc = "Tiende a caer menos que el índice en las malas rachas."; }
  else if (b <= 1.15) { label = "⚖️ Neutral"; desc = "Se comporta de forma muy similar al índice."; }
  else if (b <= 1.4) { label = "⚡ Semi-cíclica"; desc = "Amplifica moderadamente los movimientos del mercado."; }
  else { label = "🚀 Cíclica / Agresiva"; desc = "Amplifica los movimientos del mercado: mayores subidas, mayores caídas."; }

  return { beta, corr, downsideBeta: dBeta, capture, label, desc };
}

// Texto de escenarios futuros coherente con el perfil calculado
export function scenarioText(profile, ind, fund, name) {
  if (!profile) return null;
  const b = profile.beta ?? 1;
  const db = profile.downsideBeta ?? b;
  const pct = x => `${(x * 100).toFixed(1)}%`;
  const vol = ind.annVol;
  const dy = fund?.dividendYield;
  const pe = fund?.trailingPE;

  const notes = [];

  // 1) Mercado
  const dropMove = b * 0.10;
  notes.push({
    icon: "📉",
    title: "Si el mercado cae un 10%",
    text: `Con una beta de ${b.toFixed(2)}, el comportamiento estadísticamente esperado de ${name} sería ${dropMove < -0.005 ? `una caída de solo el ${pct(Math.abs(dropMove))} (o incluso mantenerse plana: sus datos recientes muestran poca o nula vinculación con el índice)` : `una caída de aproximadamente el ${pct(dropMove)}`}. Su beta a la baja es ${db != null ? db.toFixed(2) : "n/d"}, es decir, ${db != null && db < b ? "históricamente ha caído MENOS de lo que sugiere su beta cuando el mercado se pone rojo (señal de resistencia)" : "en las caídas ha tendido a comportarse como sugiere su beta o algo peor"}.`
  });

  // 2) Rebida del mercado
  notes.push({
    icon: "📈",
    title: "Si el mercado sube un 10%",
    text: `En un mercado alcista, la esperanza estadística sería una subida cercana al ${pct(b * 0.10)} ${b > 1.15 ? "(más que el índice: es una acción para aprovechar rallies, pero exige aguantar los bajones)" : b < 0.85 ? "(menos que el índice: su fortaleza está en la estabilidad, no en el sprint)" : "(en línea con el índice)"}.`
  });

  // 3) Recesión
  const cyclical = b > 1.1;
  const quality = (ind.currentDD ?? 0) > -0.1 && (vol == null || vol < 0.35);
  notes.push({
    icon: "🏭",
    title: "En un escenario de recesión económica",
    text: cyclical
      ? `El perfil de ${name} es sensible al ciclo: históricamente las acciones de beta alta sufren más en recesiones, porque la caída de beneficios amplifica el castigo bursátil. Habría que esperar caídas potencialmente superiores al ${(Math.abs(db) * 15).toFixed(0)}% y una recuperación más lenta.`
      : quality
      ? `El perfil ${profile.label} sugiere que ${name} aguantaría mejor una recesión que la media del mercado: la demanda de su negocio se percibe como estable y el mercado tiende a castigarla menos en las fases de miedo. Aun así, casi ninguna acción es inmune a una recesión severa.`
      : `Aunque su beta no es extrema, en una recesión conviene vigilar el drawdown: actualmente está a ${(ind.currentDD * 100).toFixed(1)}% de sus máximos, y su volatilidad anualizada del ${(vol * 100).toFixed(0)}% indica que el mercado ya le exige cierta prima de riesgo.`
  });

  // 4) Tipos de interés
  notes.push({
    icon: "🏦",
    title: "Ante subidas de tipos de interés",
    text: pe != null && pe > 30
      ? `Con un P/E de ${pe.toFixed(0)}, la valoración de ${name} descuenta mucho crecimiento futuro, y ese tipo de acciones son las más sensibles a la subida de tipos (los beneficios lejanos valen menos al descontarlos con tipos mayores). Una subida de tipos agresiva presionaría múltiples, aunque si la empresa sigue superando expectativas el efecto puede compensarse.`
      : dy != null && dy > 0.03
      ? `Con un dividendo del ${(dy * 100).toFixed(1)}% anual, ${name} compite directamente con la renta fija: cuando los tipos suben, parte del dinero que busca rentabilidad por dividendo migra a los bonos, lo que suele limitar su revalorización (aunque el dividendo sigue pagándose).`
      : `La exposición de ${name} a los tipos parece moderada según su valoración (P/E ${pe != null ? pe.toFixed(0) : "n/d"} y dividendo ${dy != null ? (dy * 100).toFixed(1) + "%" : "bajo/nulo"}); el factor dominante sería el crecimiento de beneficios, no el coste del capital.`
  });

  // 5) Inflacion
  notes.push({
    icon: "🔥",
    title: "Con inflación alta",
    text: `Las acciones con poder de fijación de precios (consumo básico, salud, energía, marcas fuertes) suelen defenderse mejor de la inflación, mientras que las de valoración exigente y crecimiento lejano sufren más. ${pe != null && pe > 30 ? "Con el P/E actual, " + name + " encajaría más en el segundo grupo: la inflación persistente y los tipos altos serían un viento en contra notable." : b < 0.9 ? "El perfil estable de " + name + " encaja mejor con el primer grupo: podría actuar como refugio relativo si la inflación se dispara." : "El caso de " + name + " sería intermedio: dependería de si consigue trasladar el encarecimiento de costes a sus precios."}`
  });

  // 6) Cartera
  notes.push({
    icon: "🧩",
    title: "Qué papel juega en una cartera",
    text: `Con beta ${b.toFixed(2)} y correlación ${profile.corr.toFixed(2)} con el SPY, ${b < 0.8 ? "esta posición REDUCIRÍA la volatilidad total de una cartera y serviría de amortiguador en correcciones" : b <= 1.15 ? "esta posición se comportaría aproximadamente como el conjunto del mercado: ni amortigua ni amplifica" : "esta posición AMPLIFICARÍA la volatilidad de la cartera: conviene dosificarla y compensarla con activos defensivos"}.${dy != null && dy > 0.025 ? " Su dividendo añade un colchón de renta." : ""} Recuerda que beta y correlación se estiman sobre el último año: son una guía estadística, no una garantía.`
  });

  return { notes };
}
