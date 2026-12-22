// The theme button's icon shows the theme that is on: moon - dark, sun - light, half circle - as the system
// (the same three as in the menu, home.js renderThemeSwitch). Painted after the change, whoever made it (a click, Alt+T).
function switchIcon() {
  var name = { dark: "moon", light: "sun" }[localStorage.theme] || "circle-half-stroke";
  document.querySelectorAll(".changesvg").forEach(function (img) { img.src = "/assets/svg/" + name + ".svg"; });
}

//theme control
function toggleThemeManually() {
  const bodyTag = document.body;
  const themeButton = document.getElementById("theme-button");

  function setTheme(theme) {
    if (theme === "light") {
      bodyTag.classList.remove("dark");
      document.documentElement.setAttribute("data-bs-theme", "light");
      localStorage.removeItem("darkSwitch");
      document.body.removeAttribute("data-theme");
      localStorage.setItem("theme", "light");
      localStorage.setItem("themeButtonAction", "lightManual");
      
      //for TBW
   localStorage.setItem("lightMode", "light");
    } else if (theme === "dark") {
      bodyTag.classList.add("dark");
      document.documentElement.setAttribute("data-bs-theme", "dark");
          localStorage.setItem("darkSwitch", "dark");
      document.body.setAttribute("data-theme", "dark");
      localStorage.setItem("theme", "dark");
      localStorage.setItem("themeButtonAction", "darkManual");
      
            //for TBW
   localStorage.setItem("lightMode", "dark");
    } else {
      // Handle "auto" theme
      localStorage.setItem("theme", "auto");
      localStorage.setItem("themeButtonAction", "autoFollowOS");
      const darkModeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      if (darkModeMediaQuery.matches) {
        bodyTag.classList.add("dark");
        document.documentElement.setAttribute("data-bs-theme", "dark");
            localStorage.setItem("darkSwitch", "dark");
        document.body.setAttribute("data-theme", "dark");
      } else {
        bodyTag.classList.remove("dark");
        document.documentElement.setAttribute("data-bs-theme", "light");
        localStorage.removeItem("darkSwitch");
        document.body.removeAttribute("data-theme");
      }
    }
  }
//document.addEventListener("DOMContentLoaded", function () {
  window.addEventListener("load", function () {
    if (localStorage.theme && localStorage.theme !== "auto") {
      setTheme(localStorage.theme);
    } else {
      updateTheme();
    }
    switchIcon();

    const darkModeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    darkModeMediaQuery.addEventListener("change", () => {
      if ((localStorage.theme || "auto") === "auto") updateTheme(); // a theme chosen by hand stays
    });

    if (themeButton) {
      themeButton.addEventListener("click", () => {
        const currentTheme = localStorage.theme;
        let newTheme;

        if (currentTheme === "light") {
          newTheme = "dark";
        } else if (currentTheme === "dark") {
          newTheme = "auto";
        } else {
          newTheme = "light";
        }

        setTheme(newTheme);
        localStorage.theme = newTheme;
        switchIcon();
      });
      
            // Добавляем обработчик сочетания клавиш Alt + S (физическая клавиша)
  document.addEventListener("keydown", (event) => {
    if (event.altKey && event.code === "KeyT") {
      // Имитируем клик по кнопке
      themeButton.click();
    }
  });
    }
  });

  function updateTheme() {
    const darkModeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    if (darkModeMediaQuery.matches) {
      setTheme("dark");
      localStorage.theme = "auto";

    } else {
      setTheme("light");
      localStorage.theme = "auto";
    }
  }
  

  
}

// Функция для обновления выпадающих меню
function updateDropdownMenus() {
  const isDarkTheme = document.documentElement.getAttribute('data-bs-theme') === 'dark' || 
                     document.body.classList.contains('dark');
  
  document.querySelectorAll('.dropdown-menu').forEach(menu => {
    if (isDarkTheme) {
      menu.classList.add('dropdown-menu-dark');
    } else {
      menu.classList.remove('dropdown-menu-dark');
    }
  });
}


updateDropdownMenus();
toggleThemeManually();

var themeValue = localStorage.theme;
//console.log("Значение theme:", themeValue);

// Проверяем, существует ли уже themeObserver, и создаем новый только если его нет

if (!window.themeObserver) {
  window.themeObserver = new MutationObserver((mutations) => {
    mutations.forEach(mutation => {
      if (mutation.attributeName === 'data-bs-theme') {
        updateDropdownMenus();
      }
    });
  });

  // Начинаем наблюдение за <html> элементом
  window.themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-bs-theme']
  });
}

