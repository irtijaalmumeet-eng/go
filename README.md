# Rotating link

https://irtijaalmumeet-eng.github.io/go sends each visitor to a random page of the website set in `site.json`.

- `site`: the website address
- `only`: use only links containing this text, for example `/products/` (empty = all)
- `skip`: leave out links containing any of these

The page list is refreshed daily, and whenever `site.json` changes.
