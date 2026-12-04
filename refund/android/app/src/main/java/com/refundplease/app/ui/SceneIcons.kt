package com.refundplease.app.ui

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.ui.graphics.vector.ImageVector

/** 서버의 아이콘 이름(Material Symbols) → 앱 아이콘. 모르는 이름은 가게 아이콘 */
fun sceneIcon(name: String): ImageVector = when (name) {
    "local_cafe" -> Icons.Rounded.LocalCafe
    "fastfood" -> Icons.Rounded.Fastfood
    "checkroom" -> Icons.Rounded.Checkroom
    "content_cut" -> Icons.Rounded.ContentCut
    "hotel" -> Icons.Rounded.Hotel
    "fitness_center" -> Icons.Rounded.FitnessCenter
    "local_taxi" -> Icons.Rounded.LocalTaxi
    "local_convenience_store" -> Icons.Rounded.LocalConvenienceStore
    "sell" -> Icons.Rounded.Sell
    "router" -> Icons.Rounded.Router
    "movie" -> Icons.Rounded.Movie
    "local_laundry_service" -> Icons.Rounded.LocalLaundryService
    "steps" -> Icons.Rounded.DirectionsWalk
    "chair" -> Icons.Rounded.Chair
    "photo_camera" -> Icons.Rounded.PhotoCamera
    "outdoor_grill" -> Icons.Rounded.OutdoorGrill
    "ramen_dining" -> Icons.Rounded.RamenDining
    "directions_car" -> Icons.Rounded.DirectionsCar
    "restaurant" -> Icons.Rounded.Restaurant
    "bakery_dining" -> Icons.Rounded.BakeryDining
    "computer" -> Icons.Rounded.Computer
    "mic" -> Icons.Rounded.Mic
    "hot_tub" -> Icons.Rounded.HotTub
    "soup_kitchen" -> Icons.Rounded.SoupKitchen
    "delivery_dining" -> Icons.Rounded.DeliveryDining
    "drive_eta" -> Icons.Rounded.DriveEta
    "assignment_return" -> Icons.Rounded.AssignmentReturn
    "flight" -> Icons.Rounded.Flight
    "kebab_dining" -> Icons.Rounded.KebabDining
    "shopping_cart" -> Icons.Rounded.ShoppingCart
    "nightlife" -> Icons.Rounded.Nightlife
    "brunch_dining" -> Icons.Rounded.BrunchDining
    "car_repair" -> Icons.Rounded.CarRepair
    "local_pharmacy" -> Icons.Rounded.LocalPharmacy
    "sports_bar" -> Icons.Rounded.SportsBar
    "set_meal" -> Icons.Rounded.SetMeal
    "train" -> Icons.Rounded.Train
    "shopping_bag" -> Icons.Rounded.ShoppingBag
    "tv" -> Icons.Rounded.Tv
    "rice_bowl" -> Icons.Rounded.RiceBowl
    "lunch_dining" -> Icons.Rounded.LunchDining
    "storefront" -> Icons.Rounded.Storefront
    "deck" -> Icons.Rounded.Deck
    "beach_access" -> Icons.Rounded.BeachAccess
    "directions_bus" -> Icons.Rounded.DirectionsBus
    "local_pizza" -> Icons.Rounded.LocalPizza
    "icecream" -> Icons.Rounded.Icecream
    "spa" -> Icons.Rounded.Spa
    "local_parking" -> Icons.Rounded.LocalParking
    else -> Icons.Rounded.Storefront
}
