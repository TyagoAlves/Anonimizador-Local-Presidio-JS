# Nucleo vendorizado (gerado)

Os arquivos desta pasta sao copias exatas de `js/` na raiz do repositorio,
usadas pela extensao MV3 para reutilizar o mesmo nucleo da aplicacao web.

**Nao edite estes arquivos manualmente.** Edite `js/*.js` e rode:

```bash
python tools/sync_extension_core.py
```

O CI executa `python tools/sync_extension_core.py --check` e falha se houver
diferenca entre o nucleo e a copia vendorizada.
