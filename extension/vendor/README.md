# Núcleo vendorizado (gerado)

Os arquivos desta pasta são **cópias exatas** de `js/` na raiz do repositório,
usadas pela extensão MV3 para reutilizar o mesmo núcleo da aplicação web.

**Não edite estes arquivos manualmente.** Edite `js/*.js` e rode:

```bash
python tools/sync_extension_core.py
```

O CI executa `python tools/sync_extension_core.py --check` e falha se houver
diferença entre o núcleo e a cópia vendorizada.
