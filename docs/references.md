# References

Pages were read on 2026-12-28. The third column says where the sandbox is simpler than the source or differs from it. Citing a rule is not a claim of compliance: Nexus400 is a sandbox with synthetic data.

## Indonesian banking

| Subject and value in the catalogue | Source | Simplification |
| --- | --- | --- |
| BI-FAST: at most IDR 250,000,000 per transfer, customer fee IDR 2,500 | [Bank Indonesia, retail payment infrastructure](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/ritel/infrastruktur/default.aspx) | The fee is the published maximum. Bulk fees are left out. |
| SKNBI: at most IDR 1,000,000,000 per transfer, fee IDR 2,900 | [PADG 21/2019](https://www.bi.go.id/id/publikasi/peraturan/Documents/PADG_211119.pdf), [fee until 2027-06-30](https://www.bi.go.id/id/publikasi/ruang-media/news-release/Pages/sp_2827126.aspx) | Submission hours and settlement cycles are not modelled. The adapter answers at once. |
| BI-RTGS: customer transfers above IDR 100,000,000, fee at most IDR 30,000 | [Bank Indonesia, BI-RTGS](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/nilai-besar/rtgs/default.aspx), [PADG 24/2025](https://www.bi.go.id/id/publikasi/peraturan/Documents/PADG-242025.pdf) | The fee cap was found on the web page only, not in a decree. Cut-off times are not modelled. |
| QRIS: at most IDR 10,000,000 per transaction | [Bank Indonesia, QRIS](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/ritel/kanal-layanan/qris/default.aspx), [merchant rates from 2026-10-01](https://www.bi.go.id/id/publikasi/ruang-media/cerita-bi/Pages/mdr-QRIS.aspx) | The payer pays no fee. The merchant discount is not posted. |
| ATM withdrawal: IDR 10,000,000 per day | [Bank Indonesia, card limits](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/ritel/instrumen/default.aspx) | The official limit is IDR 15,000,000 for chip cards and IDR 10,000,000 for magnetic stripes. The sandbox has no cards and uses the lower one. The limits per transaction and those of web and mobile banking are invented. |
| Tax on deposit interest: 20 percent of gross, nothing up to IDR 7,500,000 | [PP 123/2015](https://jdih.kemenkeu.go.id/download/5fefcc62-90e1-4255-a56b-2f40940f6a9b/123TAHUN2015PP.pdf), [PP 131/2000](https://jdih.kemenkeu.go.id/fullText/2000/131TAHUN2000PP.pdf), [PMK 212/2018](https://jdih.kemenkeu.go.id/api/download/fulltext/2018/212~PMK.03~2018Per.pdf) | The rule adds up the deposits of a customer. The sandbox looks at one account. Lower rates for export proceeds are left out. |
| Rounding of tax to whole rupiah, half up | [DDTC on PER-11/PJ/2025](https://news.ddtc.co.id/berita/nasional/1811072/per-11pj2025-pertegas-ketentuan-pembulatan-pada-era-coretax-system) | Secondary source. The article itself was not read. |
| Inactive after 360 days and dormant after 1,800 days without a customer transaction | [POJK 24/2025](https://www.ojk.go.id/id/regulasi/Documents/Pages/POJK-24-Tahun-2025-Pengelolaan-Rekening-pada-Bank-Umum/POJK%2024%20Tahun%202025%20Pengelolaan%20Rekening%20pada%20Bank%20Umum.pdf) | Transitional rules, notices to customers and accounts for a specific purpose are left out. The example date for dormancy in the regulation does not match its own day count. The sandbox follows the count. |
| Cash transactions from IDR 500,000,000 per working day raise a flag | [UU 8/2010](https://jdih.kemenkeu.go.id/api/download/fulltext/2010/8tahun2010uu.htm) | The flag is a rule for the exercise. No report is made or sent. |
| Holidays and collective leave 2026 and 2027 | [Decree for 2026](https://www.setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2026), [decree for 2027](https://jdih.kemnaker.go.id/asset/data_puu/2026skb003.pdf), [Bank Indonesia calendar 2027](https://www.bi.go.id/id/publikasi/Kalender/Documents/Kalender-Libur-BI_2027.pdf) | Islamic dates can still move by decree. Collective leave counts as closed. |
| Currency codes and minor units | [ISO 4217 list](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml) | ISO lists two decimals for IDR. The sandbox posts whole rupiah, because no smaller unit is paid out. |

Exchange rates, product rates, other fees, authorities and risk thresholds are invented.

## IBM i

The baseline is IBM i 7.5. Syntax and behaviour were checked against documentation only. The Commitment Control and DDS manuals carry a 7.2 cover although they are served for 7.5.

| Subject | Source |
| --- | --- |
| Object locked or lock timeout: SQL0913, SQLSTATE 57033 | [SQL messages](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzala/rzalaml.htm) |
| `USE AND KEEP EXCLUSIVE LOCKS` with RS or RR | [Isolation clause](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzisocl.htm), [SELECT INTO](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzhselin.htm) |
| Commitment definitions, implicit commit and rollback at the end of an activation group, recovery at IPL | [Commitment control](https://www.ibm.com/docs/en/ssw_ibm_i_75/pdf/rzakjpdf.pdf), [COMMIT](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzc4comit.htm) |
| Journaling of tables under commitment control | [SQL programming](https://www.ibm.com/docs/en/ssw_ibm_i_75/sqlp/rbafydicomm.htm) |
| SQL precompiler for ILE RPG, stream files, `SET OPTION` | [CRTSQLRPGI](https://www.ibm.com/docs/en/ssw_ibm_i_75/cl/crtsqlrpgi.htm), [SET OPTION](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzsoption.htm) |
| Decimal precision of expressions, half adjust | [Division](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/prectdf.htm), [EXPROPTS](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/hexprop.htm), [%DECH](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/bbdech.htm) |
| `ON-EXIT` and `ON-ERROR` | [ON-EXIT](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/zzonexit.htm), [ON-ERROR](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/zzonerr.htm) |
| Binder language, signatures, activation groups | [ILE Concepts](https://www.ibm.com/docs/en/ssw_ibm_i_75/pdf/sc415606.pdf), [CRTSRVPGM](https://www.ibm.com/docs/en/i/7.5.0?topic=ssw_ibm_i_75/cl/crtsrvpgm.html) |
| JSON in SQL, `ON EMPTY` and `ON ERROR` of a table and of its columns | [JSON_TABLE](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzscajsontable.htm), [JSON_QUERY](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzscajsonquery.htm), [JSON_VALUE](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzscajsonvalue.htm) |
| SQL in CL, a scalar fullselect in `UPDATE`, `VALUES` as a table | [RUNSQL](https://www.ibm.com/docs/en/i/7.5.0?topic=ssw_ibm_i_75/cl/runsql.html), [UPDATE](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzupdt.htm), [fullselect](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzmark.htm), [DAYOFWEEK_ISO](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzscaisodweek.htm) |
| Lists in RPG | [FOR-EACH](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/zzforeach.htm), [%SPLIT](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/bbsplit.htm), [%SCANRPL](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/bbscanrp.htm), [SORTA](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/zzsorta.htm) |
| External procedures | [CREATE PROCEDURE (external)](https://www.ibm.com/docs/api/v1/content/ssw_ibm_i_75/db2/rbafzcrtpef.htm) |
| What a system offers: existence of a command and the right to it, release, products, limits of a profile, open ports | [CHKOBJ](https://www.ibm.com/docs/en/ssw_ibm_i_75/cl/chkobj.htm), [ENV_SYS_INFO](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzajq/rzajqviewenvinfo.htm), [SOFTWARE_PRODUCT_INFO](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzajq/rzajqviewsoftwareproductinfo.htm), [USER_INFO_BASIC](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzajq/rzajqviewuserinfobasic.htm), [NETSTAT_INFO](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzajq/rzajqviewnsinfo.htm), [ports of the host servers](https://www.ibm.com/support/pages/tcpip-ports-required-ibm-i-access-and-related-functions) |
| CL commands and SQL from a shell, PASE as an option of the operating system | [system](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzalf/rzalfpasesystem.htm), [db2](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzahz/rzahzdb2utility.htm), [Installing PASE](https://www.ibm.com/docs/en/ssw_ibm_i_75/rzalf/rzalfinstall.htm) |
| Precompiler commands as a product of their own | [Embedded SQL programming](https://www.ibm.com/docs/en/ssw_ibm_i_75/pdf/rzajppdf.pdf) |
| Schema with journal `QSQJRN`, and journaling in a library that has one | [CREATE SCHEMA](https://www.ibm.com/docs/en/ssw_ibm_i_75/db2/rbafzxcschema.htm), [SQL programming](https://www.ibm.com/docs/en/ssw_ibm_i_75/sqlp/rbafyjourg.htm) |
| Display files, subfiles and message subfiles | [DDS for display files](https://www.ibm.com/docs/en/ssw_ibm_i_75/pdf/rzakcpdf.pdf) |
| Journal entries as evidence | [DISPLAY_JOURNAL](https://www.ibm.com/docs/api/v1/content/ssw_ibm_i_75/rzajq/rzajqudfdisplayjournal.htm), [DSPJRN](https://www.ibm.com/docs/en/i/7.5.0?topic=ssw_ibm_i_75/cl/dspjrn.html) |
| IBM Toolbox for Java, open source as JTOpen | [JTOpen](https://github.com/IBM/JTOpen), [JDBC properties](https://www.ibm.com/docs/api/v1/content/ssw_ibm_i_75/rzahh/javadoc/com/ibm/as400/access/doc-files/JDBCProperties.html) |
