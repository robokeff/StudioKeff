# StudioKeff · סטודיו כיף לקאברים משפחתיים

עורך וידאו בעברית שרץ בדפדפן: מעלים שיר, סרטונים ותמונות (מהמחשב או מ-Google Photos), והסרטון נערך על הקצב עם פתיח, מעברים, צבע, כתוביות וסיום מעוצב.

## הפעלה ב-GitHub Pages
Settings → Pages → Source: `Deploy from a branch` → Branch: `main` / `root`.

## חיבור Google Photos (פעם אחת)
1. ב-[Google Cloud Console](https://console.cloud.google.com/) יוצרים פרויקט חדש.
2. APIs & Services → Library → מפעילים את **Google Photos Picker API**.
3. APIs & Services → OAuth consent screen: סוג External, שם האפליקציה StudioKeff, מוסיפים את ה-scope
   `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`.
   כל עוד האפליקציה במצב Testing, מוסיפים את כתובות המייל שמורשות להתחבר תחת Test users.
4. APIs & Services → Credentials → Create credentials → OAuth client ID → Web application.
   ב-Authorized JavaScript origins מוסיפים: `https://robokeff.github.io`
5. מעתיקים את ה-Client ID לקובץ `config.js`.

## קבצים
- `index.html` — האתר כולו (דף נחיתה + עורך)
- `config.js` — ה-Client ID של Google
