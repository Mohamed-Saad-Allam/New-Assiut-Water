export interface ErlangCResult {
  c: number;
  lambda: number;
  mu: number;
  a: number;
  rho: number;
  erlangC: number;
  wqHours: number;
  stable: boolean;
}

/**
 * M/M/c Erlang C queueing formula for integer server count c.
 * Uses stable iterative term accumulation and guards against rho >= 1.
 */
export function computeErlangC(lambda: number, mu: number, c: number): ErlangCResult {
  const a = lambda / mu;
  const rho = a / c;

  if (rho >= 1 || c < 1 || !Number.isInteger(c)) {
    return {
      c,
      lambda,
      mu,
      a,
      rho,
      erlangC: 1,
      wqHours: Number.POSITIVE_INFINITY,
      stable: false,
    };
  }

  let sum = 0;
  let term = 1; // a^0 / 0!
  for (let k = 0; k < c; k++) {
    if (k > 0) {
      term = (term * a) / k;
    }
    sum += term;
  }
  const termC = (term * a) / c;
  const tail = termC / (1 - rho);
  const erlangC = tail / (sum + tail);
  const wqHours = erlangC / (c * mu - lambda);

  return {
    c,
    lambda,
    mu,
    a,
    rho,
    erlangC,
    wqHours,
    stable: true,
  };
}
