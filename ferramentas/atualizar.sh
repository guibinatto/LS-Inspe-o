#!/usr/bin/env bash
# Atualização do painel pelo Ploomes e pelo Omie (usada pela tarefa agendada e pelo botão ↻).
# Só LÊ o Ploomes e o Omie. Não publica nem faz commit: deixa /tmp/painel.html pronto e testado.
#   bash ferramentas/atualizar.sh <painel-publicado-salvo.html> [rapida|completa]
# rapida   (padrão): anexos do Omie incrementais e testes rápidos (~1 min)
# completa : todos os anexos e todos os testes, inclusive o que clica em todas as telas
# Coleta do Ploomes, do Omie e do Controle de Pedidos (Lista do SharePoint) rodam ao mesmo tempo.
# Omie e Controle de Pedidos são opcionais: se falharem (ou faltarem as credenciais), segue sem eles
# e o painel mantém a última versão dessas bases.
set -uo pipefail
cd "$(dirname "$0")/.."
PUB="$1"; MODO="${2:-rapida}"; export LANG=C.UTF-8
T0=$(date +%s); passo(){ echo "[$(( $(date +%s)-T0 ))s] $*"; }
rm -rf /tmp/coleta /tmp/omie; mkdir -p /tmp/coleta /tmp/omie
node ferramentas/dados.js extrair "$PUB" /tmp/dados.json >/dev/null || { echo "FALHA: não consegui ler os dados do painel publicado"; exit 1; }
node ferramentas/dados.js injetar Painel-Executivo-LS-Fire.html /tmp/dados.json /tmp/painel.html >/dev/null
ANT=(); if [ "$MODO" = rapida ]; then node ferramentas/dados.js base /tmp/dados.json omieAnexos /tmp/anexos-anteriores.json >/dev/null && ANT=(--anexos-anteriores /tmp/anexos-anteriores.json); fi
passo "coletando Ploomes e Omie ao mesmo tempo (modo $MODO)"
( python3 -I ferramentas/ploomes_coletar.py /tmp/coleta > /tmp/ploomes.log 2>&1; echo $? > /tmp/ploomes.rc ) &
( python3 -I ferramentas/omie_coletar.py coletar /tmp/omie "${ANT[@]}" > /tmp/omie.log 2>&1 \
  && python3 -I ferramentas/omie_para_planilha.py /tmp/omie /tmp/coleta/API-Omie_Itens.xlsx >> /tmp/omie.log 2>&1; echo $? > /tmp/omie.rc ) &
if [ -n "${MS_CLIENT_ID:-}" ]; then ( python3 -I ferramentas/sharepoint_coletar.py /tmp/coleta > /tmp/sharepoint.log 2>&1; echo $? > /tmp/sharepoint.rc ) &
else echo "sem credenciais do Microsoft (MS_CLIENT_ID)" > /tmp/sharepoint.log; echo 9 > /tmp/sharepoint.rc; fi
wait
passo "coleta terminada"
if [ "$(cat /tmp/ploomes.rc)" != 0 ]; then echo "FALHA: coleta do Ploomes"; tail -5 /tmp/ploomes.log; exit 1; fi
OMIE=sim; if [ "$(cat /tmp/omie.rc)" != 0 ]; then OMIE="não ($(grep -m1 -E 'Error|FALHA|Faltam' /tmp/omie.log | cut -c1-160))"; rm -f /tmp/coleta/API-Omie_*.xlsx; fi
CTRL="$(grep -m1 '^Controle de Pedidos' /tmp/sharepoint.log)"; if [ "$(cat /tmp/sharepoint.rc)" != 0 ]; then CTRL="não ($(tail -1 /tmp/sharepoint.log | cut -c1-160))"; rm -f /tmp/coleta/API-SharePoint_*.xlsx; fi
node ferramentas/ploomes_importar.js /tmp/painel.html /tmp/coleta > /tmp/importar.log 2>&1 || { echo "FALHA: importação"; tail -5 /tmp/importar.log; exit 1; }
passo "importado: $(grep -m1 '^referência' /tmp/importar.log)"
# comissões: calculadas no recebimento e gravadas CIFRADAS (só com a senha criada no painel); sem Omie, fica a versão anterior
COMIS="sem Omie"; if [ "$(cat /tmp/omie.rc)" = 0 ]; then COMIS=$(node ferramentas/comissoes.js /tmp/omie /tmp/painel.html 2>&1 | tail -1) || COMIS="FALHA no cálculo das comissões (fica a versão anterior): $COMIS"; fi
passo "$COMIS"
TESTES=(fumaca inconsistencias-v3 futuro condicoes-pagamento produtos comissoes); [ "$MODO" = completa ] && TESTES+=(apresentacao clica-tudo)
for t in "${TESTES[@]}"; do
  out=$(timeout 600 node "testes/$t.js" /tmp/painel.html 2>&1); rc=$?
  if [ $rc != 0 ] || echo "$out" | grep -qE '^✗|ERROS \([1-9]|ERROS JS: [^n]'; then echo "FALHA: teste $t"; echo "$out" | grep -E '✗|ERROS|verificações' | head -8; exit 1; fi
done
passo "testes ok (${TESTES[*]})"
node ferramentas/publicaveis.js /tmp/painel.html /tmp/pub >/dev/null && passo "versões publicáveis em /tmp/pub · Omie: $OMIE · Controle de Pedidos: $CTRL · Comissões: ${COMIS%% ·*} · $(grep -m1 -o "em [0-9]* s" /tmp/omie.log | tail -1)"
echo "OK"
