# Android APK

GitHub Actions의 **Android APK** 워크플로에서 Run workflow를 누르거나 main 브랜치에 변경을 올리면 APK를 자동으로 빌드합니다.
완료한 실행의 Artifacts에서 Quoridor-APK를 다운로드하고 ZIP을 풀어 Quoridor.apk를 설치하세요.

Android 6.0 이상, 최신 Android System WebView 권장. 인터넷 권한 없이 앱의 HTML/CSS/JS 및 Worker를 실행합니다.
웹 버전은 저장소 루트에 그대로 유지되며 Android 빌드 때 동일 파일을 복사합니다.
디버그 서명 APK입니다. 다음 빌드의 서명이 달라 업데이트 설치가 안 되면 기존 앱 제거 후 설치해야 할 수 있습니다.

로컬 빌드: Java 17, Gradle 8.9, Android SDK 35 설치 후 `cd android && gradle :app:assembleDebug`.
