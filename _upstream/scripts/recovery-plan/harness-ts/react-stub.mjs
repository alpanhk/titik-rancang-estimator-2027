// Stub "react" minimal untuk harness non-UI.
//
// Store dan modul domain produk mengimpor hook React pada tingkat modul. Harness
// ini tidak merender komponen, jadi hook tidak boleh dipanggil. Bila dipanggil,
// stub melempar supaya kesalahan tidak tersembunyi.

function tidakDipakai(nama) {
  return function () {
    throw new Error(`react-stub: hook ${nama} dipanggil, padahal harness RECOVERY_PLAN tidak merender UI.`);
  };
}

export const useEffect = tidakDipakai("useEffect");
export const useMemo = tidakDipakai("useMemo");
export const useState = tidakDipakai("useState");
export const useLayoutEffect = tidakDipakai("useLayoutEffect");
export const useRef = tidakDipakai("useRef");
export const useCallback = tidakDipakai("useCallback");
export const useSyncExternalStore = tidakDipakai("useSyncExternalStore");

export default { useEffect, useMemo, useState, useLayoutEffect, useRef, useCallback, useSyncExternalStore };
