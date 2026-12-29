/**
 * Built-in functions: [minimum arguments, maximum arguments].
 * Source: ILE RPG Reference 7.5, table 126, https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/sc092508.pdf
 */
export const BUILTINS = {
  '%ABS': [1, 1], '%ADDR': [1, 2], '%ALLOC': [1, 1], '%BITAND': [2, 99], '%BITNOT': [1, 1], '%BITOR': [2, 99], '%BITXOR': [2, 2],
  '%CHAR': [1, 2], '%CHARCOUNT': [1, 1], '%CHECK': [2, 3], '%CHECKR': [2, 3], '%CONCAT': [2, 99], '%CONCATARR': [2, 2], '%DATA': [1, 2],
  '%DATE': [0, 2], '%DAYS': [1, 1], '%DEC': [1, 3], '%DECH': [3, 3], '%DECPOS': [1, 1], '%DIFF': [3, 4], '%DIV': [2, 2],
  '%EDITC': [2, 3], '%EDITFLT': [1, 1], '%EDITW': [2, 2], '%ELEM': [1, 2], '%EOF': [0, 1], '%EQUAL': [0, 1], '%ERROR': [0, 0],
  '%FIELDS': [1, 99], '%FLOAT': [1, 1], '%FOUND': [0, 1], '%GEN': [1, 2], '%GRAPH': [1, 2], '%HANDLER': [2, 2], '%HIVAL': [1, 1],
  '%HOURS': [1, 1], '%INFO': [1, 2], '%INT': [1, 1], '%INTH': [1, 1], '%KDS': [1, 2], '%LEFT': [2, 3], '%LEN': [1, 2], '%LIST': [1, 999],
  '%LOOKUP': [2, 4], '%LOOKUPLT': [2, 4], '%LOOKUPLE': [2, 4], '%LOOKUPGT': [2, 4], '%LOOKUPGE': [2, 4], '%LOVAL': [1, 1],
  '%LOWER': [1, 3], '%MAX': [2, 99], '%MAXARR': [1, 3], '%MIN': [2, 99], '%MINARR': [1, 3], '%MINUTES': [1, 1], '%MONTHS': [1, 1],
  '%MSECONDS': [1, 1], '%MSG': [2, 3], '%NULLIND': [1, 1], '%OCCUR': [1, 1], '%OMITTED': [1, 1], '%OPEN': [1, 1], '%PADDR': [1, 1],
  '%PARMS': [0, 0], '%PARMNUM': [1, 1], '%PARSER': [1, 2], '%PASSED': [1, 1], '%PROC': [0, 1], '%RANGE': [2, 2], '%REALLOC': [2, 2],
  '%REM': [2, 2], '%REPLACE': [2, 4], '%RIGHT': [2, 3], '%SCAN': [2, 4], '%SCANR': [2, 4], '%SCANRPL': [3, 5], '%SECONDS': [1, 1],
  '%SHTDN': [0, 0], '%SIZE': [1, 2], '%SPLIT': [1, 3], '%SQRT': [1, 1], '%STATUS': [0, 1], '%STR': [1, 2], '%SUBARR': [2, 3],
  '%SUBDT': [2, 4], '%SUBST': [2, 3], '%TARGET': [1, 2], '%THIS': [0, 0], '%TIME': [0, 2], '%TIMESTAMP': [0, 3], '%TLOOKUP': [2, 3],
  '%TRIM': [1, 2], '%TRIML': [1, 2], '%TRIMR': [1, 2], '%UCS2': [1, 2], '%UNS': [1, 1], '%UNSH': [1, 1], '%UPPER': [1, 3],
  '%XFOOT': [1, 1], '%XLATE': [3, 4], '%XML': [1, 2], '%YEARS': [1, 1],
};
