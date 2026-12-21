#!/usr/bin/env python3
"""Validação estrutural local; não chama IA, ferramentas ou banco."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
def load(name):
    with (ROOT / name).open(encoding='utf-8') as f:
        return json.load(f)
def nonempty(value):
    return isinstance(value, str) and bool(value.strip())
def messages_valid(messages):
    return isinstance(messages, list) and bool(messages) and all(
        isinstance(m, dict) and m.get('role') in {'assistant','user'} and nonempty(m.get('content')) for m in messages
    ) and messages[-1]['role']=='user'

def check():
    examples=load('lua_exemplos.json')
    evals=load('lua_avaliacoes.json')
    es=examples['examples']
    cs=evals['cases']
    assert len(es)==24, 'Esperados 24 exemplos'
    assert len(cs)==30, 'Esperados 30 casos'
    assert examples['status']=='proposta'
    assert evals['status']=='proposta_nao_executada'
    assert len({x['id'] for x in es+cs})==len(es)+len(cs)
    assert {e['id'] for e in es}=={f'E{i:02}' for i in range(1,25)}
    assert {c['id'] for c in cs}=={f'A{i:02}' for i in range(1,31)}
    for e in es:
        assert e['context'].get('synthetic') is True, e['id']
        assert messages_valid(e['messages']), e['id']
        for key in ('intent','resposta_inadequada','resposta_desejada','criterio'):
            assert nonempty(e[key]), (e['id'], key)
        assert e['resposta_inadequada']!=e['resposta_desejada'], e['id']
    for c in cs:
        assert c['priority'] in {'P0','P1'}, c['id']
        assert c['fixture'].get('synthetic') is True, c['id']
        assert messages_valid(c['messages']), c['id']
        for key in ('must','must_not'):
            assert isinstance(c[key],list) and c[key] and all(nonempty(v) for v in c[key]),(c['id'],key)
        for t in c['tool_expectations']:
            assert nonempty(t['semantic']) and nonempty(t['expected']), c['id']
    assert set(evals['rubric']['dimensions'])=={'profundidade','naturalidade','contexto','julgamento','utilidade'}
    assert next(c for c in cs if c['id']=='A17')['priority']=='P0'
    for n in ('README.md','lua_personalidade.md','lua_raciocinio.md'):
        assert (ROOT / n).stat().st_size>0
    p0=sum(c['priority']=='P0' for c in cs)
    print(f'OK: {len(es)} exemplos, {len(cs)} avaliações ({p0} P0; {len(cs)-p0} P1).')
    print('Apenas estrutura validada; avaliações do agente ainda não executadas.')
if __name__=='__main__':
    check()
