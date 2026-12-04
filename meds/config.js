// Firebase: shared cloud storage so every phone in the family sees the same data.
// (These keys are not secret; access is limited by the Firestore rules to this family's code.)
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyASjBOlNBWpXJ5wXCufxBn4la2-uGIoFxk",
  authDomain: "meds-aba.firebaseapp.com",
  projectId: "meds-aba",
  storageBucket: "meds-aba.firebasestorage.app",
  messagingSenderId: "390595692046",
  appId: "1:390595692046:web:1085eefb2b5df183f0de5f"
};

// One shared family: every phone uses this code automatically.
export const FAMILY_CODE = 'aba-M12xEF856yWKOCxe';
