# Skarbonka

[![CI](https://github.com/kkamilll/skarbonka/actions/workflows/ci.yml/badge.svg)](https://github.com/kkamilll/skarbonka/actions/workflows/ci.yml)

Aplikacja do domowych finansów. Pokazuje, ile masz na koncie, ile z tego możesz wydać do końca miesiąca i kto komu wisi.

**[Demo z przykładowymi danymi](https://kkamilll.github.io/skarbonka/?demo)** · [Otwórz aplikację](https://kkamilll.github.io/skarbonka/)

![Ekran główny](docs/screenshot.png)

## Funkcje

- Jedno konto: wpływy, wydatki, oszczędności i długi zmieniają ten sam stan.
- Wpisy jednorazowe, comiesięczne i roczne. Subskrypcje i wypłata księgują się same.
- Plan miesiąca i podział wydatków na kategorie.
- Cele oszczędnościowe z wyliczoną kwotą na miesiąc.
- Długi i podział rachunku co do grosza.
- Kopia danych (JSON) i eksport wydatków (CSV).

## Uruchomienie

Wymaga [Node.js](https://nodejs.org) 22.13 lub nowszego. Nie trzeba niczego instalować.

```bash
git clone https://github.com/kkamilll/skarbonka.git
cd skarbonka
npm run start:open
```

W Windows wystarczy dwuklik na `Uruchom Skarbonke.bat`. Port, hasło i katalog danych można ustawić w pliku `.env` (wzór: `.env.example`).

## Gdzie są dane

| Wersja | Baza danych |
| --- | --- |
| Lokalna | plik SQLite w `data/`, kopia robi się raz dziennie |
| GitHub Pages | SQLite w przeglądarce (WebAssembly + IndexedDB), nic nie jest wysyłane |

Obie wersje używają tego samego kodu. Dane między nimi przenosi się przez kopię w Ustawieniach.

**Rejestracja nie jest potrzebna.** Każdy ma dane tylko u siebie, więc nie ma wspólnego serwera, na którym trzeba by rozdzielać użytkowników. Wersję lokalną można zabezpieczyć hasłem w Ustawieniach.

## Rozwój

```bash
npm install     # sql.js, potrzebne tylko do testów i wersji na Pages
npm test
npm run build   # wersja statyczna w dist/
```

```
server/   API i logika (Node.js, node:sqlite, bez zależności)
public/   interfejs (HTML, CSS, JavaScript, bez frameworka)
web/      uruchamianie kodu serwera w przeglądarce
scripts/  budowanie wersji na GitHub Pages
tests/    testy (node:test)
```

Każdy push do `main` uruchamia testy i publikuje stronę.

## Plany rozwoju

- [ ] Opcjonalne konto z logowaniem i bazą w chmurze (np. Supabase), żeby mieć te same dane na telefonie i komputerze
- [ ] Import historii z banku (CSV)
- [ ] Limity wydatków dla kategorii
- [ ] Wykres wydatków z kolejnych miesięcy
- [ ] Instalacja na telefonie i praca bez internetu (PWA)

## Autor

[kkamilll](https://github.com/kkamilll)

## Licencja

[MIT](LICENSE)
