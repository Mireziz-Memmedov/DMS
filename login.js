$(document).ready(function () {

    // Password göstər / gizlət
    $("#passwordToggle").on("click", function () {

        const password = $("#password");
        const icon = $(this).find("i");

        if (password.attr("type") === "password") {

            password.attr("type", "text");

            icon
                .removeClass("fa-eye-slash")
                .addClass("fa-eye");

            $(this).attr("aria-label", "Şifrəni gizlət");

        } else {

            password.attr("type", "password");

            icon
                .removeClass("fa-eye")
                .addClass("fa-eye-slash");

            $(this).attr("aria-label", "Şifrəni göstər");
        }

    });


    // Daxil ol
    $("#forgotHelp").on("click", function (event) {
        event.preventDefault();
        $("#loginFeedback").text(translations[currentLanguage]["login.help"]).prop("hidden",false);
    });
    $('#loginForm').on('submit', function (e) {

        e.preventDefault();

        const username = $('#username').val().trim();
        const password = $('#password').val();

        if (username === '') {
            $('#username').focus();
            return;
        }

        if (password === '') {
            $('#password').focus();
            return;
        }


        if ($("#loginButton").prop("disabled")) return;
        $("#loginButton").prop("disabled",true).attr("aria-busy","true");
        $("#loginFeedback").prop("hidden",true);
        const slow = setTimeout(()=>$("#loginFeedback").text(translations[currentLanguage]["login.slow"]).prop("hidden",false), 4000);
        // Backend login
        $.ajax({

            url: API_URL + "/api/login/",
            type: 'POST', timeout: 90000,
            complete: function () {
                clearTimeout(slow);
                $("#loginButton").prop("disabled",false).removeAttr("aria-busy");
            },

            contentType: 'application/json',

            data: JSON.stringify({
                username: username,
                password: password
            }),

            success: function (response) {

                startSession(response, $("#rememberMe").prop("checked"));

                // Chats səhifəsinə keç
                window.location.href = "./chats.html";
            },

            error: function (xhr) {

                const key = xhr.status === 401 ? "login.invalidCredentials" : "login.error";
                $("#loginFeedback").text(translations[currentLanguage][key]).prop("hidden",false);
            }

        });

    });

});
